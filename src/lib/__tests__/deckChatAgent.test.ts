import { beforeEach, describe, expect, it, vi } from 'vitest';

// Scripted replies for the mocked SDK: each stream() call takes the next one.
const script: { message: unknown; text?: string }[] = [];
const requests: Record<string, unknown>[] = [];

vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {}
  class Anthropic {
    static APIError = APIError;
    beta = {
      messages: {
        stream: (params: Record<string, unknown>) => {
          // Copy what was sent: the loop keeps appending to the same array.
          requests.push({ ...params, messages: [...(params.messages as unknown[])] });
          const next = script.shift()!;
          let onText: ((d: string) => void) | undefined;
          return {
            on: (_: string, cb: (d: string) => void) => (onText = cb),
            finalMessage: async () => {
              if (next.text) onText?.(next.text);
              return next.message;
            },
          };
        },
      },
    };
  }
  return { default: Anthropic };
});

const { runTurn, settle } = await import('../deckChat/agent');

const usage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: null };
const settings = { apiKey: 'k', model: 'claude-opus-5-5' as const, effort: 'medium' as const };
const env = {
  format: 'modern',
  lists: () => ({ main: [{ name: 'Mountain', quantity: 60 }], side: [] }),
  resolve: async () => new Map(),
  search: vi.fn(async () => []),
};
const callbacks = () => ({ onMessages: vi.fn(), onPartial: vi.fn(), onTool: vi.fn(), onUsage: vi.fn() });

beforeEach(() => {
  script.length = 0;
  requests.length = 0;
  env.search.mockClear();
});

describe('runTurn', () => {
  it('runs a tool, sends the result back in one message, and stops at the answer', async () => {
    script.push(
      { message: { stop_reason: 'tool_use', usage, content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'search_cards', input: { query: 't:goblin' } }] } },
      { message: { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'Here you go.' }] }, text: 'Here you go.' },
    );
    const cb = callbacks();
    const r = await runTurn({ settings, webSearch: false, history: [], userContent: [{ type: 'text', text: 'Find goblins' }], env, callbacks: cb });

    expect(env.search).toHaveBeenCalledWith('(t:goblin) f:modern');
    expect(r.problem).toBeUndefined();
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    const results = r.messages[2].content as { type: string; tool_use_id: string }[];
    expect(results).toEqual([expect.objectContaining({ type: 'tool_result', tool_use_id: 't1' })]);
    expect(r.usage.requests).toBe(2);
    // Opus 5.5 at $4/$20: 2 × (1000 in + 100 out) = $0.012.
    expect(r.usage.cost).toBeCloseTo(0.012, 6);
    expect(cb.onPartial).toHaveBeenCalledWith('Here you go.');
    expect(cb.onTool).toHaveBeenCalledWith('search_cards');

    // Request shape: fallbacks on, cached, our tools, no web search unless asked.
    expect(requests[0]).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'], cache_control: { type: 'ephemeral' }, output_config: { effort: 'medium' } });
    expect((requests[0].tools as { name: string }[]).map((t) => t.name)).toEqual(['search_cards', 'get_cards', 'evaluate_changes', 'propose_changes', 'propose_notes', 'propose_sideboard_guide', 'propose_directions']);
    // The second request carries the whole history so far.
    expect((requests[1].messages as unknown[]).length).toBe(3);
  });

  it('adds web search when asked, with the basic version on Haiku', async () => {
    script.push({ message: { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'ok' }] } }, { message: { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'ok' }] } });
    await runTurn({ settings, webSearch: true, history: [], userContent: [{ type: 'text', text: 'meta?' }], env, callbacks: callbacks() });
    await runTurn({ settings: { ...settings, model: 'claude-haiku-5-5' }, webSearch: true, history: [], userContent: [{ type: 'text', text: 'meta?' }], env, callbacks: callbacks() });
    const types = requests.map((q) => (q.tools as { type?: string }[]).at(-1)!.type);
    expect(types).toEqual(['web_search_20260209', 'web_search_20250305']);
    // Haiku has no server-side fallbacks.
    expect(requests[1].fallbacks).toBeUndefined();
  });

  it('keeps the history valid after a refusal that cut off a tool call', async () => {
    script.push({ message: { stop_reason: 'refusal', usage, content: [{ type: 'text', text: 'Partial' }, { type: 'tool_use', id: 'x', name: 'search_cards', input: {} }] } });
    const r = await runTurn({ settings, webSearch: false, history: [], userContent: [{ type: 'text', text: 'hi' }], env, callbacks: callbacks() });
    expect(r.problem).toMatch(/declined/);
    expect(r.messages.at(-1)).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Partial' }] });
  });

  it('settles an interrupted history by dropping unanswered tool calls', () => {
    const pending = [
      { role: 'user' as const, content: 'q' },
      { role: 'assistant' as const, content: [{ type: 'tool_use' as const, id: 'a', name: 'search_cards', input: {} }] },
    ];
    expect(settle(pending)).toEqual([pending[0]]);
    expect(settle([pending[0]])).toEqual([pending[0]]);
  });
});
