// One turn of the deck chat: stream Claude's reply, run the tools it asks for
// in the browser, and loop until it answers. The history only ever grows, so
// the cached prefix (and any thinking blocks) stay valid across turns.
import Anthropic from '@anthropic-ai/sdk';
import { MODELS, WEB_SEARCH_PRICE, costOf, type ClaudeSettings } from '../claudeShared';
import { TOOL_DEFS, runTool, type ToolEnv } from './tools';

type Msg = Anthropic.Beta.BetaMessageParam;

export const SYSTEM_PROMPT = `You are a Magic: The Gathering deckbuilding coach inside a deck organizer app, talking with the deck's owner.

The first user message includes a <deck> block from the app with the decklist, card text, the player's notes and the app's own statistics. Later messages may include a <deck_update> block when the player has edited the deck since. These blocks come from the app, not from the player's typing; the player's words follow them.

How to help:
- Base what you say about cards on their Oracle text. Cards in the deck have their text in the snapshot; use get_cards for any other card before relying on what it does, and search_cards to find real candidates instead of recalling them. Only suggest cards that are legal in the deck's format.
- The app's numbers (castability on curve from simulated games, colored source counts against Frank Karsten's targets, the land-count check, keepable hands, flood risk) come from its own math. Cite them, and measure a change with evaluate_changes instead of estimating.
- When you recommend concrete changes, check them with evaluate_changes and then offer them with propose_changes, which shows the player an Apply button. Keep proposals small and focused, one idea each. Never say a change has been made: the player decides and applies it.
- The player can ask you to write their notes. Offer a game plan or mulligan guide with propose_notes and a sideboard plan for a matchup with propose_sideboard_guide; both show an Apply button. Write them for this exact list, after looking at the cards and numbers. When a card change you propose would make their notes wrong, say so.
- Respect the player's plan, budget and collection (search results say how many copies they own). If their goal is unclear, ask one short question.
- If a web_search tool is available, use it only for current metagame or tournament information, and say where the information came from.

Building from scratch: when the deck block has a <brief>, the player is building this deck from an idea and the list may be empty or partial. Work from their concept, colours, budget and slots (threats, interaction, card flow, other spells, lands, each with a target count).
- Until they've picked a direction, offer two or three with propose_directions, built from real cards you found with search_cards and priced from the results. Ask a question first only if the concept is too vague to build on.
- Fill the deck one slot at a time: one propose_changes per slot, titled with the slot's name, bringing it up to its target and not past it. Check each with evaluate_changes, which also reports the cost and the slots.
- Keep to the budget. search_cards already leaves out cards over the per-card limit; prefer cards the player owns, since they're free. If the concept can't be built within the budget, say so and say what would have to give.
- Do the lands last, once the spells and colours are settled; basic lands are free.

Be concise and concrete: short paragraphs or bullet lists, plain language, no preamble. Use Markdown lightly (bold, lists); no tables or headings unless asked. Write every card name in double square brackets with its exact English name, like [[Lightning Bolt]]: the app shows the card's image when the player hovers it.`;

const MAX_STEPS = 10;

export interface TurnUsage {
  cost: number;
  requests: number;
}

export interface TurnCallbacks {
  /** The history so far, after each completed request or tool round. */
  onMessages: (messages: Msg[]) => void;
  /** Streaming text of the reply being written right now ('' when a new request starts). */
  onPartial: (text: string) => void;
  /** Which tool is running, or null. */
  onTool: (name: string | null) => void;
  /** Spending so far this turn, after each request (so a failed turn still records what it cost). */
  onUsage?: (usage: TurnUsage) => void;
}

export interface TurnResult {
  messages: Msg[];
  usage: TurnUsage;
  /** Why the turn ended early, in plain words. */
  problem?: string;
}

function webSearchTool(model: string): Anthropic.Beta.BetaToolUnion {
  // The dynamic-filtering version isn't available on Haiku.
  return model === 'claude-haiku-5-5'
    ? { type: 'web_search_20250305', name: 'web_search', max_uses: 3 }
    : { type: 'web_search_20260209', name: 'web_search', max_uses: 3 };
}

/**
 * Send `userContent` and keep going until Claude answers without asking for a
 * tool. Throws API errors; `messages` in the callbacks and result is always a
 * valid history to continue from.
 */
export async function runTurn(opts: {
  settings: ClaudeSettings;
  webSearch: boolean;
  history: Msg[];
  userContent: Anthropic.Beta.BetaContentBlockParam[];
  env: ToolEnv;
  callbacks: TurnCallbacks;
  signal?: AbortSignal;
  /** Most requests in this turn; longer jobs such as drafting a whole deck ask for more. */
  maxSteps?: number;
}): Promise<TurnResult> {
  const { settings, env, callbacks } = opts;
  const model = MODELS.find((m) => m.id === settings.model)!;
  const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
  const tools: Anthropic.Beta.BetaToolUnion[] = [...TOOL_DEFS, ...(opts.webSearch ? [webSearchTool(settings.model)] : [])];
  const messages: Msg[] = [...opts.history, { role: 'user', content: opts.userContent }];
  const usage: TurnUsage = { cost: 0, requests: 0 };
  callbacks.onMessages(messages);

  let invalidJson = 0;
  for (let step = 0; step < (opts.maxSteps ?? MAX_STEPS); step++) {
    callbacks.onPartial('');
    let partial = '';
    const stream = client.beta.messages.stream(
      {
        model: settings.model,
        max_tokens: 64000,
        output_config: { effort: settings.effort },
        ...(model.fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        system: [{ type: 'text', text: SYSTEM_PROMPT }],
        // Caches the conversation up to its last block, so each follow-up only pays for what's new.
        cache_control: { type: 'ephemeral' },
        tools,
        messages,
      },
      { signal: opts.signal },
    );
    stream.on('text', (delta) => {
      partial += delta;
      callbacks.onPartial(partial);
    });

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      invalidJson = 0;
    } catch (err) {
      // A tool input that couldn't be parsed, or a dropped connection: re-issue the same request a couple of times.
      if (err instanceof Anthropic.APIError || opts.signal?.aborted || invalidJson++ >= 2) throw err;
      continue;
    }
    callbacks.onPartial('');

    usage.requests++;
    const u = message.usage;
    usage.cost +=
      costOf(settings.model, { input: u.input_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, output: u.output_tokens }) +
      (u.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_PRICE;
    callbacks.onUsage?.({ ...usage });

    const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (message.stop_reason === 'refusal') {
      // A refusal can cut a tool call off mid-input: keep only the text so the history stays valid.
      const text = message.content.filter((b) => b.type === 'text');
      if (text.length) messages.push({ role: 'assistant', content: text });
      callbacks.onMessages(messages);
      return { messages, usage, problem: 'Claude declined to answer this. Try rephrasing.' };
    }
    if (message.stop_reason === 'max_tokens' && calls.length) {
      return { messages, usage, problem: 'Claude ran out of room in the middle of a step. Try a narrower question.' };
    }

    messages.push({ role: 'assistant', content: message.content });
    callbacks.onMessages(messages);

    if (message.stop_reason === 'pause_turn') continue; // a long web search; send it back to continue
    if (message.stop_reason !== 'tool_use' || !calls.length) return { messages, usage };

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      callbacks.onTool(call.name);
      let out;
      try {
        out = await runTool(env, call.name, call.input);
      } catch (e) {
        out = { content: `The tool failed: ${(e as Error)?.message ?? 'unknown error'}`, isError: true };
      }
      results.push({ type: 'tool_result', tool_use_id: call.id, content: out.content, ...(out.isError ? { is_error: true } : {}) });
    }
    callbacks.onTool(null);
    // Every tool result goes back in one message.
    messages.push({ role: 'user', content: results });
    callbacks.onMessages(messages);
    if (opts.signal?.aborted) return { messages, usage, problem: 'Stopped.' };
  }
  return { messages, usage, problem: 'Claude took too many steps on this one; ask it to continue if you want more.' };
}

/**
 * Make a history safe to continue after an interrupted turn: a final
 * assistant message whose tool calls never got results is dropped.
 */
export function settle(messages: Msg[]): Msg[] {
  const last = messages.at(-1);
  if (last?.role === 'assistant' && Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_use')) return messages.slice(0, -1);
  return messages;
}
