import { afterEach, describe, expect, it, vi } from 'vitest';
import { bareName, chatModels, fromOutput, readStream, runTurnChatGPT, toInput, toolsFor } from '../deckChat/openai';

const sse = (events: unknown[]) => {
  const text = events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('');
  const bytes = new TextEncoder().encode(text);
  // Split mid-event to exercise buffering.
  const cut = Math.floor(bytes.length / 2);
  return new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.slice(0, cut));
      c.enqueue(bytes.slice(cut));
      c.close();
    },
  });
};

describe('ChatGPT conversion', () => {
  it('turns the stored history into Responses input items', () => {
    const input = toInput([
      { role: 'user', content: [{ type: 'text', text: '<deck>…</deck>' }, { type: 'text', text: 'Hi' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'c1', name: 'search_cards', input: { query: 'q' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'results' }] },
      { role: 'assistant', content: 'Done.' },
    ]);
    expect(input).toEqual([
      { role: 'user', content: '<deck>…</deck>\n\nHi' },
      { role: 'assistant', content: 'Looking.' },
      { type: 'function_call', call_id: 'c1', name: 'search_cards', arguments: '{"query":"q"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'results' },
      { role: 'assistant', content: 'Done.' },
    ]);
  });

  it('reads output back into stored blocks, stripping namespaces', () => {
    const { content, calls } = fromOutput([
      { type: 'reasoning' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Let me check.' }] },
      { type: 'function_call', call_id: 'k', name: 'deck.evaluate_changes', arguments: '{"changes":[]}' },
      { type: 'function_call', call_id: 'b', name: 'get_cards', arguments: '{oops' },
    ]);
    expect(content[0]).toEqual({ type: 'text', text: 'Let me check.' });
    expect(calls.map((c) => [c.name, !!c.bad])).toEqual([['evaluate_changes', false], ['get_cards', true]]);
    expect(bareName('deck__propose_changes')).toBe('propose_changes');
    expect(bareName('other')).toBe('other');
  });

  it('groups the tools in a namespace, with a plain fallback', () => {
    const ns = toolsFor('namespace') as { type: string; tools: { name: string }[] }[];
    expect(ns[0].type).toBe('namespace');
    expect(ns[0].tools.map((t) => t.name)).toEqual(['search_cards', 'get_cards', 'evaluate_changes', 'propose_changes', 'propose_notes', 'propose_sideboard_guide', 'propose_directions']);
    expect((toolsFor('plain') as { type: string }[]).every((t) => t.type === 'function')).toBe(true);
  });

  it('streams text and requires a completed response', async () => {
    const deltas: string[] = [];
    const final = await readStream(sse([{ type: 'response.output_text.delta', delta: 'He' }, { type: 'response.output_text.delta', delta: 'llo' }, { type: 'response.completed', response: { status: 'completed', output: [] } }]), (d) => deltas.push(d));
    expect(deltas.join('')).toBe('Hello');
    expect(final.status).toBe('completed');
    await expect(readStream(sse([{ type: 'response.output_text.delta', delta: 'x' }]), () => {})).rejects.toThrow(/dropped/);
    await expect(readStream(sse([{ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }]), () => {})).rejects.toThrow(/usage limit/);
  });
});

describe('runTurnChatGPT', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('runs a tool through the helper and stops at the answer', async () => {
    const bodies: { input: unknown[]; tools: unknown[]; store: boolean; instructions: string }[] = [];
    const replies = [
      [{ type: 'response.completed', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'f1', name: 'search_cards', arguments: '{"query":"t:goblin"}' }] } }],
      [{ type: 'response.output_text.delta', delta: 'Try these.' }, { type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Try these.' }] }] } }],
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toBe('http://127.0.0.1:1455/responses');
        expect((init.headers as Record<string, string>)['X-Planeswalk']).toBe('1');
        bodies.push(JSON.parse(init.body as string));
        return new Response(sse(replies.shift()!), { status: 200 });
      }),
    );
    const search = vi.fn(async () => []);
    const r = await runTurnChatGPT({
      route: { kind: 'plan' },
      model: 'gpt-test',
      history: [],
      userContent: [{ type: 'text', text: 'Goblins?' }],
      env: { format: 'modern', lists: () => ({ main: [], side: [] }), resolve: async () => new Map(), search },
      callbacks: { onMessages: vi.fn(), onPartial: vi.fn(), onTool: vi.fn() },
    });
    expect(search).toHaveBeenCalledWith('(t:goblin) f:modern');
    expect(r.problem).toBeUndefined();
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(bodies[0]).toMatchObject({ model: 'gpt-test', store: false, stream: true });
    expect(bodies[0].instructions).toMatch(/deckbuilding coach/);
    expect(bodies[1].input.slice(-2)).toEqual([
      { type: 'function_call', call_id: 'f1', name: 'search_cards', arguments: '{"query":"t:goblin"}' },
      expect.objectContaining({ type: 'function_call_output', call_id: 'f1' }),
    ]);
  });

  it('explains a plan limit error from the helper', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'subscription_sharing_usage_limit_exceeded' } }), { status: 429 })));
    await expect(
      runTurnChatGPT({
      route: { kind: 'plan' },
        model: 'm',
        history: [],
        userContent: [{ type: 'text', text: 'hi' }],
        env: { format: 'modern', lists: () => ({ main: [], side: [] }), resolve: async () => new Map(), search: async () => [] },
        callbacks: { onMessages: vi.fn(), onPartial: vi.fn(), onTool: vi.fn() },
      }),
    ).rejects.toThrow(/usage limit/);
  });
});

describe('ChatGPT with an API key', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps chat models and drops special ones, newest first', () => {
    expect(chatModels(['gpt-5', 'gpt-6.1', 'gpt-4o-audio-preview', 'text-embedding-3-large', 'dall-e-3', 'gpt-6.1-mini', 'o4-mini', 'gpt-image-1', 'tts-1'])).toEqual(['o4-mini', 'gpt-6.1-mini', 'gpt-6.1', 'gpt-5']);
  });

  it('calls OpenAI directly with the key and plain function tools', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(sse([{ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] }] } }]));
      }),
    );
    const r = await runTurnChatGPT({
      route: { kind: 'key', apiKey: 'sk-test' },
      model: 'gpt-x',
      history: [],
      userContent: [{ type: 'text', text: 'hi' }],
      env: { format: 'modern', lists: () => ({ main: [], side: [] }), resolve: async () => new Map(), search: async () => [] },
      callbacks: { onMessages: vi.fn(), onPartial: vi.fn(), onTool: vi.fn() },
    });
    expect(r.problem).toBeUndefined();
    expect(calls[0].url).toBe('https://api.openai.com/v1/responses');
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer sk-test');
    expect(h['X-Planeswalk']).toBeUndefined();
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.tools.every((t: { type: string }) => t.type === 'function')).toBe(true);
  });
});
