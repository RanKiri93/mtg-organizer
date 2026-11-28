// Asking Claude for its next move. Each request is self-contained: the cached
// part (tools, table rules, Claude's decklist) never changes during a game; the
// rest is the current board, your rulings, and what kind of decision is due.
import Anthropic from '@anthropic-ai/sdk';
import type { Card } from '../scryfall';
import { CARD_FILTERS, cardsOf, isCreature, stats, type CardDb, type GameState, type GCard } from './engine';
import type { AiAction, Destination, Effect, Window } from './actions';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'strongest play', price: { input: 4, output: 20, cacheRead: 0.2 }, fallbacks: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'good balance', price: { input: 2, output: 10, cacheRead: 0.1 }, fallbacks: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'fast and cheap', price: { input: 0.1, output: 0.5, cacheRead: 0.01 }, fallbacks: false },
] as const;
export type ModelId = (typeof MODELS)[number]['id'];
export type Effort = 'low' | 'medium' | 'high';

export interface ClaudeSettings {
  apiKey: string;
  model: ModelId;
  effort: Effort;
}

export interface Usage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  cost: number;
}

export interface MoveResult {
  action: AiAction | null;
  usage: Usage;
  /** When no move came back: why. */
  problem?: string;
}

const obj = (properties: Record<string, unknown>) => ({ type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false });
const SAY = { type: 'string', description: 'One short sentence to your opponent about this move, shown at the table.' };
const PLAN = { type: 'string', description: 'Private notes to yourself for later decisions (your game plan, what you suspect). Under 300 characters. Repeat your previous notes if nothing changed.' };
// Effects only require "kind"; the other fields are optional and depend on it.
const EFFECT = {
  type: 'object' as const,
  properties: {
    kind: { type: 'string', enum: ['damage', 'life', 'destroy', 'exile', 'bounce', 'move', 'draw', 'discard', 'mill', 'counters', 'token', 'tap', 'untap', 'search', 'reveal_until', 'look'] },
    target: { type: 'string', description: '"me", "opponent", or a card id' },
    amount: { type: 'integer' },
    zone: { type: 'string', enum: ['library', 'hand', 'battlefield', 'graveyard', 'exile'] },
    name: { type: 'string' },
    power: { type: 'integer' },
    toughness: { type: 'integer' },
    tapped: { type: 'boolean' },
    filter: { type: 'string', enum: CARD_FILTERS, description: 'reveal_until: the kind of card to stop at.' },
    rest: { type: 'string', enum: ['bottom_random', 'bottom', 'graveyard', 'exile'], description: 'reveal_until: where the other revealed cards go.' },
  },
  required: ['kind'],
  additionalProperties: false,
};
const EFFECTS = { type: 'array', items: EFFECT, description: 'What happens when this resolves, as table edits. Empty if nothing beyond the card itself.' };
const IDS = { type: 'array', items: { type: 'string' } };

const TOOLS = [
  {
    name: 'play_land',
    description: 'Play a land from your hand (once per turn, your main phase only).',
    input_schema: obj({ card_id: { type: 'string' }, enters_tapped: { type: 'boolean', description: 'True if this land enters tapped under the current conditions.' }, say: SAY, plan: PLAN }),
  },
  {
    name: 'cast_spell',
    description: 'Cast a spell from your hand. The table moves the card itself (permanents to the battlefield, instants and sorceries to the graveyard); list only its other effects.',
    input_schema: obj({
      card_id: { type: 'string' },
      tap_ids: { ...IDS, description: 'Ids of the lands or mana sources you tap to pay.' },
      targets: { type: 'string', description: 'Targets and choices in words, e.g. "Ragavan (c12)". Empty if none.' },
      effects: EFFECTS,
      say: SAY,
      plan: PLAN,
    }),
  },
  {
    name: 'use_ability',
    description: 'Activate an ability of one of your permanents (fetch lands, planeswalkers, equip…), or put a triggered ability of yours into effect.',
    input_schema: obj({
      card_id: { type: 'string' },
      tap_self: { type: 'boolean', description: 'The cost includes tapping this permanent.' },
      sacrifice_self: { type: 'boolean', description: 'The cost includes sacrificing this permanent.' },
      tap_ids: { ...IDS, description: 'Other permanents tapped to pay (mana sources).' },
      effects: EFFECTS,
      say: SAY,
      plan: PLAN,
    }),
  },
  {
    name: 'attack',
    description: 'Declare attackers (your first main phase only). Combat damage is dealt by the table after your opponent blocks.',
    input_schema: obj({ attacker_ids: IDS, say: SAY, plan: PLAN }),
  },
  {
    name: 'block',
    description: "Declare blockers against your opponent's attack. An empty list means no blocks.",
    input_schema: obj({ blocks: { type: 'array', items: obj({ blocker_id: { type: 'string' }, attacker_id: { type: 'string' } }) }, say: SAY, plan: PLAN }),
  },
  {
    name: 'arrange',
    description: 'Finish an effect that showed you cards (after a "look" effect): say where each card you looked at goes. You may also move cards from your hand (Brainstorm). Cards put on top are listed top first.',
    input_schema: obj({
      moves: { type: 'array', items: obj({ card_id: { type: 'string' }, to: { type: 'string', enum: ['hand', 'battlefield', 'graveyard', 'exile', 'library_top', 'library_bottom'] } }) },
      say: SAY,
      plan: PLAN,
    }),
  },
  {
    name: 'pass',
    description: 'Do nothing now: end your turn, or let the spell you were asked about resolve.',
    input_schema: obj({ say: SAY, plan: PLAN }),
  },
];
// Not strict: the API compiles strict schemas into a grammar, and these are too large for it
// ("compiled grammar is too large"). Moves are checked by parseAction instead.

const RULES = `You are playing a game of Magic: The Gathering against a human opponent who is testing their deck. Play to win, like a strong, practical tournament player. Your opponent runs the table and enforces the rules on an honor system: they see each move you propose and accept or decline it.

How this table works:
- Every card has an id like c42. "me" means you; "opponent" means your opponent.
- Reply with exactly one tool call per message: one move at a time. You will be asked again after each move.
- The table handles untapping, drawing, combat damage (basic: no first strike, trample, lifelink or deathtouch) and putting dead creatures into the graveyard. For keyword effects in combat, propose a use_ability afterwards with the extra effects.
- Mana: tap your lands by listing their ids in tap_ids. Check that the lands you tap can make the colors you need, and that they are untapped.
- Effects are edits to the table: damage (target + amount), life (target + amount, negative to lose), destroy/exile/bounce (target card), move (target card + zone; zone "library" puts it on the bottom of its owner's library), draw/mill (target player + amount), discard (target card in your hand), counters (target card + amount; +1/+1 counters on creatures, loyalty on planeswalkers), token (target player who gets it, name, power, toughness, amount, tapped), tap/untap (target card), search (name of a card in your library, zone, tapped; the library is then shuffled; zone "library" means shuffle and put the card on top).
- Fetch lands: use_ability with sacrifice_self, a life effect of -1 on "me", and a search for the land you fetch.
- You can't see your library, so never name or guess its cards. For effects that dig into it:
  - "Reveal cards until you reveal a … card": a reveal_until effect. The table reveals and moves the cards for you. Set filter (land, nonland, creature, noncreature, instant_or_sorcery, artifact, enchantment, permanent, any), zone for the card found (default hand), rest for the others (default bottom_random), and amount for a highest mana value (cascade: nonland, amount = the spell's mana value minus 1, zone exile, rest bottom_random; then cast the exiled card in a later move). Example: Abundant Harvest choosing land is reveal_until with filter land.
  - "Look at the top N cards" and then choose (scry, surveil, Impulse, Collected Company, Ancient Stirrings): a look effect with amount N. You'll then be shown those cards with their ids and asked to finish with the arrange tool, placing each one. For draw-then-put-back effects (Brainstorm), draw 3 then look with amount 0, and arrange the cards from your hand onto library_top.
  - Shuffling the whole library to find a named card is search, as before.
- Your opponent's hand and both libraries are hidden from you. Never assume what they hold.
- If your opponent declined a move and gave a reason, that reason is a ruling for the rest of the game. Follow it.
- Keep "say" short and in character as a friendly opponent; don't reveal your hand.`;

function cardLine(c: Card) {
  const pt = c.power !== undefined ? ` ${c.power}/${c.toughness}` : c.loyalty ? ` loyalty ${c.loyalty}` : '';
  return `${c.name} ${c.manaCost || ''} — ${c.typeLine}${pt}\n  ${c.oracleText.replace(/\n/g, ' / ')}`;
}

/** The stable, cached part of the prompt: rules plus Claude's own decklist. */
export function systemPrompt(deckName: string, deck: { name: string; quantity: number }[], db: CardDb): string {
  const lines = deck.map((e) => {
    const c = db.get(e.name);
    return `${e.quantity}x ${c ? cardLine(c) : e.name}`;
  });
  return `${RULES}\n\nYour deck, "${deckName}" (${deck.reduce((n, e) => n + e.quantity, 0)} cards):\n${lines.join('\n')}`;
}

function permanent(c: GCard, db: CardDb): string {
  const bits = [c.tapped ? 'tapped' : 'untapped'];
  if (isCreature(c, db)) {
    const s = stats(c, db);
    bits.push(`${s.power}/${s.toughness}`);
    if (c.damage) bits.push(`${c.damage} damage`);
    if (c.sick) bits.push('entered this turn');
  }
  if (c.counters) bits.push(`${c.counters} counter${c.counters === 1 ? '' : 's'}`);
  if (c.attacking) bits.push('attacking');
  if (c.token) bits.push('token');
  return `[${c.id}] ${c.name} (${bits.join(', ')})`;
}

const list = (cs: GCard[], f: (c: GCard) => string) => (cs.length ? cs.map(f).join('; ') : 'none');

/** The changing part of the prompt: the board from Claude's point of view. */
export function boardPrompt(g: GameState, db: CardDb): string {
  const mine = (z: Parameters<typeof cardsOf>[2]) => cardsOf(g, 'ai', z);
  const theirs = (z: Parameters<typeof cardsOf>[2]) => cardsOf(g, 'you', z);
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const c of [...theirs('battlefield'), ...theirs('graveyard'), ...theirs('exile'), ...theirs('stack')]) {
    if (seen.has(c.name) || c.token) continue;
    seen.add(c.name);
    const info = db.get(c.name);
    if (info) texts.push(cardLine(info));
  }
  return [
    `Turn ${g.turn}. ${g.active === 'ai' ? 'Your' : "Your opponent's"} turn, ${g.phase === 'main1' ? 'first main phase' : g.phase === 'main2' ? 'second main phase' : g.phase}. ${g.players.ai.landPlayed ? 'You have played a land this turn.' : 'You have not played a land this turn.'}`,
    '',
    `You: ${g.players.ai.life} life, ${mine('library').length} cards in library.`,
    `Your hand: ${list(mine('hand'), (c) => `[${c.id}] ${c.name}`)}`,
    `Your battlefield: ${list(mine('battlefield'), (c) => permanent(c, db))}`,
    `Your graveyard: ${list(mine('graveyard'), (c) => c.name)}`,
    mine('exile').length ? `Your exile: ${list(mine('exile'), (c) => c.name)}` : '',
    '',
    `Opponent: ${g.players.you.life} life, ${theirs('hand').length} cards in hand, ${theirs('library').length} in library.`,
    `Opponent's battlefield: ${list(theirs('battlefield'), (c) => permanent(c, db))}`,
    `Opponent's graveyard: ${list(theirs('graveyard'), (c) => c.name)}`,
    theirs('stack').length ? `On the stack: ${list(theirs('stack'), (c) => `[${c.id}] ${c.name}`)}` : '',
    texts.length ? `\nOpponent's cards you can see:\n${texts.join('\n')}` : '',
    `\nRecent events:\n${g.log.slice(-14).map((l) => `- T${l.turn} ${l.side === 'ai' ? 'You' : l.side === 'you' ? 'Opponent' : 'Table'}: ${l.text}`).join('\n')}`,
    g.rulings.length ? `\nRulings from your opponent (follow these):\n${g.rulings.map((r) => `- ${r}`).join('\n')}` : '',
    g.aiPlan ? `\nYour notes: ${g.aiPlan}` : '',
    pendingPrompt(g),
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** What Claude is looking at, while it finishes a "look" effect. Only Claude sees this. */
function pendingPrompt(g: GameState): string {
  if (!g.pending) return '';
  const cards = g.pending.ids.map((id) => g.cards.find((c) => c.id === id)).filter((c): c is GCard => !!c && c.zone === 'library');
  return cards.length
    ? `\nYou are resolving ${g.pending.source}. The top ${cards.length} card${cards.length === 1 ? '' : 's'} of your library, top first: ${cards.map((c) => `[${c.id}] ${c.name}`).join('; ')}.`
    : `\nYou are resolving ${g.pending.source}.`;
}

export function windowPrompt(g: GameState, window: Window, db: CardDb): string {
  if (window === 'resolve')
    return `Finish resolving ${g.pending?.source ?? 'your effect'} with the arrange tool, following its card text: place every card you looked at (hand, battlefield, graveyard, exile, library_top or library_bottom), plus any cards from your hand it asks you to put back.`;
  if (window === 'block') {
    const attackers = g.cards.filter((c) => c.attacking).map((c) => permanent(c, db));
    return `Your opponent attacks with: ${attackers.join('; ')}. Declare your blocks with the block tool (an empty list for no blocks).`;
  }
  if (window === 'respond') {
    const stack = cardsOf(g, 'you', 'stack');
    return `Your opponent is casting ${stack.map((c) => `[${c.id}] ${c.name}`).join(', ')}. You may respond with an instant-speed cast_spell or use_ability, or pass to let it resolve.`;
  }
  return g.phase === 'main1'
    ? 'It is your first main phase. Choose your next move: play_land, cast_spell, use_ability, attack (moves to combat), or pass (ends your turn without attacking).'
    : 'It is your second main phase, after combat. Choose your next move: play_land, cast_spell, use_ability, or pass to end your turn.';
}

function costOf(model: ModelId, u: Usage): number {
  const p = MODELS.find((m) => m.id === model)!.price;
  return (u.input * p.input + u.cacheWrite * p.input * 1.25 + u.cacheRead * p.cacheRead + u.output * p.output) / 1e6;
}

type Parsed = { action: AiAction } | { problem: string };

const isStr = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
const optInt = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
const KINDS = new Set(['damage', 'life', 'destroy', 'exile', 'bounce', 'move', 'draw', 'discard', 'mill', 'counters', 'token', 'tap', 'untap', 'search', 'reveal_until', 'look']);
const FILTERS = new Set<string>(CARD_FILTERS);
const RESTS = new Set(['bottom_random', 'bottom', 'graveyard', 'exile']);
const DESTINATIONS = new Set(['hand', 'battlefield', 'graveyard', 'exile', 'library_top', 'library_bottom']);
const ZONES = new Set(['library', 'hand', 'battlefield', 'graveyard', 'exile']);

function parseEffects(v: unknown): Effect[] | string {
  if (!Array.isArray(v)) return 'effects must be a list';
  const out: Effect[] = [];
  for (const e of v) {
    if (!e || typeof e !== 'object' || !KINDS.has((e as { kind?: string }).kind ?? '')) return `unknown effect ${JSON.stringify(e)}`;
    const x = e as Record<string, unknown>;
    out.push({
      kind: x.kind as Effect['kind'],
      target: isStr(x.target) ? x.target : null,
      amount: optInt(x.amount),
      zone: isStr(x.zone) && ZONES.has(x.zone) ? (x.zone as Effect['zone']) : null,
      name: isStr(x.name) ? x.name : null,
      power: optInt(x.power),
      toughness: optInt(x.toughness),
      tapped: isBool(x.tapped) ? x.tapped : null,
      filter: isStr(x.filter) && FILTERS.has(x.filter) ? (x.filter as Effect['filter']) : null,
      rest: isStr(x.rest) && RESTS.has(x.rest) ? (x.rest as Effect['rest']) : null,
    });
  }
  return out;
}

/** Check a tool call's input by hand (the tools aren't strict) and turn it into a move. */
export function parseAction(name: string, input: unknown): Parsed {
  if (!input || typeof input !== 'object') return { problem: `${name} came without input` };
  const x = input as Record<string, unknown>;
  const say = isStr(x.say) ? x.say : '';
  const plan = isStr(x.plan) ? x.plan : '';
  const missing = (field: string) => ({ problem: `${name} needs a valid "${field}"` });
  switch (name) {
    case 'play_land':
      if (!isStr(x.card_id)) return missing('card_id');
      return { action: { type: 'play_land', card_id: x.card_id, enters_tapped: isBool(x.enters_tapped) ? x.enters_tapped : false, say, plan } };
    case 'cast_spell': {
      if (!isStr(x.card_id)) return missing('card_id');
      const effects = parseEffects(x.effects ?? []);
      if (typeof effects === 'string') return { problem: effects };
      return { action: { type: 'cast_spell', card_id: x.card_id, tap_ids: isIds(x.tap_ids) ? x.tap_ids : [], targets: isStr(x.targets) ? x.targets : '', effects, say, plan } };
    }
    case 'use_ability': {
      if (!isStr(x.card_id)) return missing('card_id');
      const effects = parseEffects(x.effects ?? []);
      if (typeof effects === 'string') return { problem: effects };
      return {
        action: { type: 'use_ability', card_id: x.card_id, tap_self: x.tap_self === true, sacrifice_self: x.sacrifice_self === true, tap_ids: isIds(x.tap_ids) ? x.tap_ids : [], effects, say, plan },
      };
    }
    case 'attack':
      if (!isIds(x.attacker_ids)) return missing('attacker_ids');
      return { action: { type: 'attack', attacker_ids: x.attacker_ids, say, plan } };
    case 'block': {
      const blocks = Array.isArray(x.blocks) ? x.blocks : null;
      if (!blocks || !blocks.every((b) => b && isStr(b.blocker_id) && isStr(b.attacker_id))) return missing('blocks');
      return { action: { type: 'block', blocks: blocks.map((b) => ({ blocker_id: b.blocker_id, attacker_id: b.attacker_id })), say, plan } };
    }
    case 'arrange': {
      const moves = Array.isArray(x.moves) ? x.moves : null;
      if (!moves || !moves.every((m) => m && isStr(m.card_id) && isStr(m.to) && DESTINATIONS.has(m.to))) return missing('moves');
      return { action: { type: 'arrange', moves: moves.map((m) => ({ card_id: m.card_id, to: m.to as Destination })), say, plan } };
    }
    case 'pass':
      return { action: { type: 'pass', say, plan } };
    default:
      return { problem: `"${name}" isn't one of the moves` };
  }
}

export async function requestMove(opts: {
  settings: ClaudeSettings;
  system: string;
  game: GameState;
  db: CardDb;
  window: Window;
  /** Feedback on the previous attempt, e.g. a declined move and the reason. */
  feedback?: string;
  signal?: AbortSignal;
}): Promise<MoveResult> {
  const { settings, game, db, window } = opts;
  const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
  const model = MODELS.find((m) => m.id === settings.model)!;
  const text = [boardPrompt(game, db), opts.feedback ? `\n${opts.feedback}` : '', `\n${windowPrompt(game, window, db)} Answer with exactly one tool call.`].join('\n');

  const response = await client.beta.messages.create(
    {
      model: settings.model,
      max_tokens: 16000,
      output_config: { effort: settings.effort },
      ...(model.fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      tools: TOOLS,
      tool_choice: { type: 'auto', disable_parallel_tool_use: true },
      system: [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral', ttl: '1h' } }],
      messages: [{ role: 'user', content: text }],
    },
    { signal: opts.signal },
  );

  const u = response.usage;
  const usage: Usage = {
    input: u.input_tokens,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    output: u.output_tokens,
    cost: 0,
  };
  usage.cost = costOf(settings.model, usage);

  if (response.stop_reason === 'refusal') return { action: null, usage, problem: 'Claude declined to answer this request.' };
  if (response.stop_reason === 'max_tokens') return { action: null, usage, problem: 'Claude ran out of room before choosing a move.' };
  const call = response.content.find((b) => b.type === 'tool_use');
  if (!call || call.type !== 'tool_use') return { action: null, usage, problem: 'Claude answered without choosing a move.' };
  const parsed = parseAction(call.name, call.input);
  return 'action' in parsed ? { action: parsed.action, usage } : { action: null, usage, problem: `Claude's move didn't fit the format: ${parsed.problem}.` };
}

export function errorMessage(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was rejected. Check it in the settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return "This API key can't use that model.";
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the API. Wait a moment and try again.';
  if (e instanceof Anthropic.BadRequestError) return `The request was rejected: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API. Check your connection.";
  if (e instanceof Anthropic.APIError) return `API error ${e.status}: ${e.message}`;
  return (e as Error)?.message ?? 'Something went wrong.';
}
