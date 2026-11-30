// The deck chat's tools. They run in the browser on the app's own code:
// Scryfall search, card lookup, the castability and land-count checks, and
// proposals the player can apply: card changes (to their unsaved edits),
// strategy notes, and sideboard plans.
import type Anthropic from '@anthropic-ai/sdk';
import type { DeckEntry } from '../parseDeck';
import { adjust, withoutEmpty, type Board, type CardChange } from '../deckDiff';
import type { DraftAction, Lists } from '../draft';
import { castability } from '../castability';
import { checkDeck, problems } from '../legality';
import { landAdvice, landCount } from '../landCount';
import { manaBase } from '../manaBase';
import { keyNumbers, type ResolvedEntry } from '../stats';
import { cardKey, type Card } from '../scryfall';
import { cardLine } from './context';
import type { DeckBrief } from '../../data/db';
import { SLOTS, SLOT_NAMES, deckCost, fillSlots, type SlotKey } from '../buildPlan';

const CHANGES_SCHEMA = {
  type: 'array',
  description: 'Card changes. Negative delta removes copies, positive adds them.',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Exact English card name as Scryfall prints it.' },
      board: { type: 'string', enum: ['main', 'side'] },
      delta: { type: 'integer', description: 'Copies to add (positive) or remove (negative). Never 0.' },
    },
    required: ['name', 'board', 'delta'],
    additionalProperties: false,
  },
} as const;

const GUIDE_LINES = (description: string) =>
  ({
    type: 'array',
    description,
    items: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Exact card name as the decklist has it.' }, quantity: { type: 'integer', minimum: 1 } },
      required: ['name', 'quantity'],
      additionalProperties: false,
    },
  }) as const;

/** Longest note we accept from the model, in characters. */
export const MAX_NOTE = 1500;

export const TOOL_DEFS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'search_cards',
    description:
      "Search Scryfall for cards, using Scryfall search syntax (e.g. `t:creature c:g mv<=2 o:\"draw a card\"`). The deck's format legality is added automatically. Returns up to 20 cards sorted by popularity, with cost, type, text, price and how many copies the player owns. Use it to find real candidates before suggesting cards that aren't in the deck.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A Scryfall search query.' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_cards',
    description: "Look up the exact Oracle text of up to 10 cards by name. Use it before relying on what a card not in the deck does.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { names: { type: 'array', items: { type: 'string' }, description: 'Exact card names.' } },
      required: ['names'],
      additionalProperties: false,
    },
  },
  {
    name: 'evaluate_changes',
    description:
      "Try card changes on the current deck (unsaved edits included) without touching it, and get before/after numbers from the app: deck size, lands, average mana value, keepable hands, flood risk, the land-count check, colored sources, castability on curve, and format problems. Use it to check a change before proposing it, and quote its numbers rather than estimating.",
    eager_input_streaming: true,
    input_schema: { type: 'object', properties: { changes: CHANGES_SCHEMA }, required: ['changes'], additionalProperties: false },
  },
  {
    name: 'propose_changes',
    description:
      "Show the player a concrete set of card changes with an Apply button. Applying adds them to their unsaved edits, where they can review, undo or save. Use one proposal per coherent idea (e.g. 'Lower the curve'), keep main-deck size unchanged unless the change is about land count or deck size, and evaluate it first. Don't repeat the list in your reply; the player sees it.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A few words, e.g. "Cheaper removal".' },
        reason: { type: 'string', description: 'One or two sentences: what this fixes and the trade-off.' },
        changes: CHANGES_SCHEMA,
      },
      required: ['title', 'reason', 'changes'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_notes',
    description:
      "Offer to fill in the deck's strategy notes: the Game plan and/or Mulligan fields. The player sees the text with an Apply button that replaces what's in that field now. Write in the player's voice, as notes to themselves: specific to this list (name the key cards), practical, a short paragraph or a few lines each, plain text without Markdown. Base it on the cards and the app's numbers. If they already have notes, keep what still holds unless they asked for a rewrite. Don't repeat the text in your reply.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        game_plan: { type: 'string', description: 'How the deck wins: its role, key cards and turns, what to dig for, what to play around.' },
        mulligan: { type: 'string', description: 'Which seven-card hands to keep and which to send back, on the play and on the draw, and what to bottom after a mulligan.' },
        reason: { type: 'string', description: 'Optional, one sentence: what you based it on or what changed from their notes.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'propose_sideboard_guide',
    description:
      "Offer a sideboard plan for one matchup, which the player can save to the deck's sideboard guides with an Apply button (it replaces an existing plan for the same opponent). IN cards come from the current sideboard and OUT cards from the current main deck, with no more copies than the deck has, and the counts must balance so the deck stays the same size. Add short notes on how the matchup plays. Don't repeat the plan in your reply.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        opponent: { type: 'string', description: 'The matchup, e.g. "Mono-Red Aggro" or "Control".' },
        in: GUIDE_LINES('Cards to bring in from the sideboard.'),
        out: GUIDE_LINES('Cards to take out of the main deck.'),
        notes: { type: 'string', description: 'How to play the matchup after siding, in a few lines of plain text.' },
      },
      required: ['opponent', 'in', 'out', 'notes'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_directions',
    description:
      "Only for a deck being built from scratch (the deck block has a <brief>). Offer two or three distinct ways to build the player's concept within their format and budget, before filling the deck. Each has a short title, a summary of how it plays, its key cards (real cards you found with search_cards), a rough cost of the cards to buy, its colours, and slot targets that add up to the deck size. The player picks one with a button, which sets the deck's colours and slot targets. Don't repeat the directions in your reply.",
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        directions: {
          type: 'array',
          minItems: 2,
          maxItems: 3,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'A few words, e.g. "Prowess burn".' },
              summary: { type: 'string', description: 'Two or three sentences: how it wins, its strengths, the trade-off.' },
              key_cards: { type: 'array', items: { type: 'string' }, description: 'Four to eight exact card names that define it.' },
              estimated_cost: { type: 'number', description: 'Rough dollar cost of the cards the player would need to buy.' },
              colors: { type: 'array', items: { type: 'string', enum: ['W', 'U', 'B', 'R', 'G'] } },
              targets: {
                type: 'object',
                description: 'Cards per slot for the main deck.',
                properties: Object.fromEntries(SLOTS.map((k) => [k, { type: 'integer', minimum: 0 }])),
                required: [...SLOTS],
                additionalProperties: false,
              },
            },
            required: ['title', 'summary', 'key_cards', 'estimated_cost', 'colors', 'targets'],
            additionalProperties: false,
          },
        },
      },
      required: ['directions'],
      additionalProperties: false,
    },
  },
];

/** What a tool needs from the app. Injected so the tools stay testable. */
export interface ToolEnv {
  format: string;
  /** The deck as it is right now, unsaved edits included. */
  lists: () => Lists;
  /** Cards by exact or near-exact name (cached or fetched); missing names are left out. */
  resolve: (names: string[]) => Promise<Map<string, Card>>;
  search: (query: string) => Promise<Card[]>;
  owned?: Map<string, number>;
  /** The brief, while the deck is being built from scratch. */
  brief?: DeckBrief;
}

export interface ToolOutcome {
  content: string;
  isError?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Validate a changes array from model output. Returns the problem as a string when it doesn't fit. */
export function parseChanges(v: unknown): CardChange[] | string {
  if (!Array.isArray(v) || !v.length) return 'changes must be a non-empty list';
  const out: CardChange[] = [];
  for (const c of v) {
    if (!isObj(c) || !isStr(c.name) || (c.board !== 'main' && c.board !== 'side') || !Number.isInteger(c.delta) || c.delta === 0)
      return `each change needs a name, a board ("main" or "side") and a non-zero whole-number delta; got ${JSON.stringify(c)}`;
    out.push({ name: c.name.trim(), board: c.board as Board, delta: c.delta as number });
  }
  return out;
}

export interface Direction {
  title: string;
  summary: string;
  keyCards: string[];
  cost?: number;
  colors: string[];
  targets?: Record<SlotKey, number>;
}

/** Directions from model output. A string says what's wrong. */
export function parseDirections(v: unknown): Direction[] | string {
  if (!Array.isArray(v) || v.length < 2 || v.length > 3) return 'give two or three directions';
  const out: Direction[] = [];
  for (const d of v) {
    if (!isObj(d) || !isStr(d.title) || !isStr(d.summary)) return `each direction needs a title and a summary; got ${JSON.stringify(d)}`;
    const keyCards = Array.isArray(d.key_cards) ? d.key_cards.filter(isStr).map((s) => s.trim()) : [];
    const colors = Array.isArray(d.colors) ? [...new Set(d.colors.filter((c): c is string => isStr(c) && 'WUBRG'.includes(c)))].sort((a, b) => 'WUBRG'.indexOf(a) - 'WUBRG'.indexOf(b)) : [];
    let targets: Record<SlotKey, number> | undefined;
    if (isObj(d.targets)) {
      const t = d.targets;
      if (!SLOTS.every((k) => Number.isInteger(t[k]) && (t[k] as number) >= 0)) return `targets need a whole number of at least 0 for each of ${SLOTS.join(', ')}`;
      targets = Object.fromEntries(SLOTS.map((k) => [k, t[k] as number])) as Record<SlotKey, number>;
    }
    const cost = typeof d.estimated_cost === 'number' && Number.isFinite(d.estimated_cost) && d.estimated_cost >= 0 ? d.estimated_cost : undefined;
    out.push({ title: d.title.trim(), summary: d.summary.trim(), keyCards, cost, colors, targets });
  }
  return out;
}

/** The deck with the changes made. Removing more copies than there are is an error. */
export function applyChanges(lists: Lists, changes: CardChange[]): Lists | string {
  let next = { main: [...lists.main], side: [...lists.side] };
  for (const c of changes) {
    const have = next[c.board].find((e) => e.name === c.name)?.quantity ?? 0;
    if (c.delta < 0 && have < -c.delta) return `can't remove ${-c.delta} ${c.name} from the ${c.board === 'main' ? 'main deck' : 'sideboard'}: it has ${have}`;
    next = { ...next, [c.board]: adjust(next[c.board], c.name, c.delta) };
  }
  return { main: withoutEmpty(next.main), side: withoutEmpty(next.side) };
}

/** Editor actions for a set of changes: removals and additions on the same board pair up as swaps, so history shows "out → in". */
export function changeActions(changes: CardChange[]): DraftAction[] {
  const actions: DraftAction[] = [];
  for (const board of ['main', 'side'] as Board[]) {
    const outs = changes.filter((c) => c.board === board && c.delta < 0).flatMap((c) => Array.from({ length: -c.delta }, () => c.name));
    const ins = changes.filter((c) => c.board === board && c.delta > 0).flatMap((c) => Array.from({ length: c.delta }, () => c.name));
    const pairs = Math.min(outs.length, ins.length);
    for (let i = 0; i < pairs; i++) actions.push({ type: 'swap', out: { name: outs[i], board }, in: { name: ins[i], board } });
    for (const name of outs.slice(pairs)) actions.push({ type: 'adjust', name, board, delta: -1 });
    for (const name of ins.slice(pairs)) actions.push({ type: 'adjust', name, board, delta: 1 });
  }
  return actions;
}

/** Strategy notes from model output, trimmed. A string says what's wrong. */
export function parseNotes(input: Record<string, unknown>): { gamePlan?: string; mulligan?: string; reason: string } | string {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const gamePlan = text(input.game_plan);
  const mulligan = text(input.mulligan);
  if (!gamePlan && !mulligan) return 'give game_plan, mulligan or both';
  if ((gamePlan?.length ?? 0) > MAX_NOTE || (mulligan?.length ?? 0) > MAX_NOTE) return `keep each note under ${MAX_NOTE} characters`;
  return { gamePlan, mulligan, reason: text(input.reason) ?? '' };
}

export interface GuideDraft {
  opponent: string;
  in: DeckEntry[];
  out: DeckEntry[];
  notes: string;
}

/**
 * A sideboard plan from model output, checked against the deck: IN from the
 * sideboard, OUT from the main deck, within the copies there are, balanced.
 * Names are matched without regard to case and given the deck's spelling.
 */
export function parseGuide(input: Record<string, unknown>, lists: Lists): GuideDraft | string {
  if (!isStr(input.opponent)) return 'opponent is required';
  const read = (v: unknown, pool: DeckEntry[], where: string): DeckEntry[] | string => {
    if (!Array.isArray(v)) return `${where === 'sideboard' ? 'in' : 'out'} must be a list`;
    const out = new Map<string, number>();
    for (const l of v) {
      if (!isObj(l) || !isStr(l.name) || !Number.isInteger(l.quantity) || (l.quantity as number) < 1) return `each line needs a name and a quantity of at least 1; got ${JSON.stringify(l)}`;
      const entry = pool.find((e) => e.name.toLowerCase() === (l.name as string).trim().toLowerCase());
      if (!entry) return `${l.name} isn't in the ${where}`;
      out.set(entry.name, (out.get(entry.name) ?? 0) + (l.quantity as number));
      if (out.get(entry.name)! > entry.quantity) return `the ${where} has only ${entry.quantity} ${entry.name}`;
    }
    return [...out].map(([name, quantity]) => ({ name, quantity })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const ins = read(input.in, lists.side, 'sideboard');
  if (typeof ins === 'string') return ins;
  const outs = read(input.out, lists.main, 'main deck');
  if (typeof outs === 'string') return outs;
  if (!ins.length && !outs.length) return 'a plan needs at least one card in or out';
  const n = (es: DeckEntry[]) => es.reduce((s, e) => s + e.quantity, 0);
  if (n(ins) !== n(outs)) return `${n(ins)} in but ${n(outs)} out: the counts must match so the deck stays the same size`;
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
  if (notes.length > MAX_NOTE) return `keep the notes under ${MAX_NOTE} characters`;
  return { opponent: input.opponent.trim(), in: ins, out: outs, notes };
}

/** Fix the names in a set of changes to Scryfall's spelling; reports any it can't find. */
async function canonical(env: ToolEnv, changes: CardChange[]): Promise<CardChange[] | string> {
  const inDeck = new Set([...env.lists().main, ...env.lists().side].map((e) => e.name));
  const unknown = [...new Set(changes.map((c) => c.name).filter((n) => !inDeck.has(n)))];
  const found = await env.resolve(unknown);
  const missing = unknown.filter((n) => !found.has(n));
  if (missing.length) return `Scryfall doesn't know ${missing.join(', ')}. Check the spelling, or find the card with search_cards.`;
  return changes.map((c) => (inDeck.has(c.name) ? c : { ...c, name: found.get(c.name)!.name }));
}

async function resolveLists(env: ToolEnv, lists: Lists): Promise<{ main: ResolvedEntry[]; side: ResolvedEntry[] }> {
  const cards = await env.resolve([...lists.main, ...lists.side].map((e) => e.name));
  const r = (es: DeckEntry[]) => es.map((e) => ({ ...e, card: cards.get(e.name) }));
  return { main: r(lists.main), side: r(lists.side) };
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Before/after numbers for a set of changes, as plain text for the model. */
export async function evaluate(env: ToolEnv, changes: CardChange[]): Promise<ToolOutcome> {
  const fixed = await canonical(env, changes);
  if (typeof fixed === 'string') return { content: fixed, isError: true };
  const beforeLists = env.lists();
  const afterLists = applyChanges(beforeLists, fixed);
  if (typeof afterLists === 'string') return { content: afterLists, isError: true };
  const [b, a] = await Promise.all([resolveLists(env, beforeLists), resolveLists(env, afterLists)]);

  const kb = keyNumbers(b.main), ka = keyNumbers(a.main);
  const row = (label: string, x: string, y: string) => `${label}: ${x === y ? x : `${x} → ${y}`}`;
  const lc = (m: ResolvedEntry[]) => {
    const c = landCount(m, env.format);
    return c ? `${landAdvice(c) ?? 'looks right'} (typical ${c.low}–${c.high})` : 'n/a';
  };
  const src = (m: ResolvedEntry[]) => manaBase(m).map((r) => `${r.color} ${r.sources}/${r.need}`).join(', ') || 'none';
  const castB = new Map(castability(b.main, { iterations: 600 }).map((r) => [`${r.name}|${r.cost}`, r.onCurve]));
  const castA = castability(a.main, { iterations: 600 });
  const notable = castA
    .map((r) => ({ r, before: castB.get(`${r.name}|${r.cost}`) }))
    .filter(({ r, before }) => r.onCurve < 0.9 || before === undefined || Math.abs(r.onCurve - before) >= 0.03)
    .slice(0, 12)
    .map(({ r, before }) => `${r.name} ${r.cost} turn ${r.turn}: ${before === undefined ? `new, ${pct(r.onCurve)}` : `${pct(before)} → ${pct(r.onCurve)}`}`);
  const issues = problems(checkDeck(a.main, a.side, env.format)).map((c) => c.text);
  const brief = env.brief;
  const building: string[] = [];
  if (brief) {
    const usd = (n: number) => `$${n.toFixed(2)}`;
    const cost = (l: { main: ResolvedEntry[]; side: ResolvedEntry[] }) => usd(deckCost([...l.main, ...l.side], env.owned, brief.ownedFree).cost);
    const slots = (m: ResolvedEntry[]) => new Map(fillSlots(m, brief.targets, brief.placed).map((f) => [f.key, f]));
    const sb = slots(b.main), sa = slots(a.main);
    building.push(
      `${row('Cost of cards to buy', cost(b), cost(a))}${brief.budgetTotal !== undefined ? ` (budget ${usd(brief.budgetTotal)})` : ''}`,
      `Slots (now/target): ${SLOTS.map((k) => `${SLOT_NAMES[k]} ${sb.get(k)!.count === sa.get(k)!.count ? sa.get(k)!.count : `${sb.get(k)!.count} → ${sa.get(k)!.count}`}/${sa.get(k)!.target}`).join(', ')}`,
    );
  }

  return {
    content: [
      `Changes: ${fixed.map((c) => `${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)} ${c.name} (${c.board})`).join(', ')}.`,
      row('Main deck size', String(kb.size), String(ka.size)),
      row('Lands', String(kb.lands), String(ka.lands)),
      row('Average mana value', kb.avgMv.toFixed(2), ka.avgMv.toFixed(2)),
      row('Keepable 7s', pct(kb.keepable), pct(ka.keepable)),
      row('Flood risk', pct(kb.flood), pct(ka.flood)),
      row('Land count check', lc(b.main), lc(a.main)),
      row('Colored sources (have/want)', src(b.main), src(a.main)),
      `Castable on curve, changed or below 90%: ${notable.length ? notable.join('; ') : 'nothing notable'}.`,
      `Format and deck problems after the change: ${issues.length ? issues.join('; ') : 'none'}.`,
      ...building,
    ].join('\n'),
  };
}

export async function runTool(env: ToolEnv, name: string, input: unknown): Promise<ToolOutcome> {
  if (!isObj(input)) return { content: 'The tool input should be an object.', isError: true };
  switch (name) {
    case 'search_cards': {
      if (!isStr(input.query)) return { content: 'query must be a non-empty string', isError: true };
      const legal = env.format !== 'other' && !/\b(f|format|legal):/i.test(input.query) ? ` f:${env.format}` : '';
      const limit = env.brief?.budgetPerCard;
      const cheap = limit !== undefined && !/\b(usd|eur|tix)[<>=:]/i.test(input.query) ? ` usd<=${limit}` : '';
      const cards = (await env.search(`(${input.query})${legal}${cheap}`)).slice(0, 20);
      if (!cards.length) return { content: `No cards match \`${input.query}${legal}${cheap}\`.` };
      return {
        content: cards
          .map((c) => {
            const owned = env.owned?.get(cardKey(c.name)) ?? 0;
            const extras = [c.priceUsd !== undefined ? `$${c.priceUsd.toFixed(2)}` : null, owned ? `player owns ${owned}` : null].filter(Boolean).join(', ');
            return `- ${cardLine(1, c.name, c).replace(/^1 /, '')}${extras ? ` (${extras})` : ''}`;
          })
          .join('\n'),
      };
    }
    case 'get_cards': {
      const names = Array.isArray(input.names) ? input.names.filter(isStr).slice(0, 10) : [];
      if (!names.length) return { content: 'names must be a list of card names', isError: true };
      const found = await env.resolve(names);
      return {
        content: names.map((n) => (found.has(n) ? `- ${cardLine(1, found.get(n)!.name, found.get(n)).replace(/^1 /, '')}` : `- ${n}: not found on Scryfall`)).join('\n'),
      };
    }
    case 'evaluate_changes': {
      const changes = parseChanges(input.changes);
      return typeof changes === 'string' ? { content: changes, isError: true } : evaluate(env, changes);
    }
    case 'propose_changes': {
      if (!isStr(input.title) || !isStr(input.reason)) return { content: 'title and reason are required', isError: true };
      const changes = parseChanges(input.changes);
      if (typeof changes === 'string') return { content: changes, isError: true };
      const fixed = await canonical(env, changes);
      if (typeof fixed === 'string') return { content: fixed, isError: true };
      const after = applyChanges(env.lists(), fixed);
      if (typeof after === 'string') return { content: after, isError: true };
      return { content: 'Shown to the player with an Apply button. They decide whether to apply it.' };
    }
    case 'propose_notes': {
      const notes = parseNotes(input);
      return typeof notes === 'string' ? { content: notes, isError: true } : { content: 'Shown to the player with an Apply button. They decide whether to use it.' };
    }
    case 'propose_sideboard_guide': {
      const guide = parseGuide(input, env.lists());
      return typeof guide === 'string' ? { content: guide, isError: true } : { content: 'Shown to the player with an Apply button. They decide whether to save it.' };
    }
    case 'propose_directions': {
      if (!env.brief) return { content: 'This deck isn\'t being built from scratch; propose changes instead.', isError: true };
      const directions = parseDirections(input.directions);
      return typeof directions === 'string'
        ? { content: directions, isError: true }
        : { content: 'Shown to the player with a button on each direction. Wait for them to pick one before filling the deck.' };
    }
    default:
      return { content: `There is no tool called ${name}.`, isError: true };
  }
}

/** A proposal as the UI shows it, read back from the model's tool call. */
export type Proposal =
  | { kind: 'changes'; id: string; title: string; reason: string; changes: CardChange[] }
  | { kind: 'notes'; id: string; reason: string; gamePlan?: string; mulligan?: string }
  | { kind: 'guide'; id: string; opponent: string; in: DeckEntry[]; out: DeckEntry[]; notes: string }
  | { kind: 'directions'; id: string; directions: Direction[] };

const PROPOSAL_TOOLS = new Set(['propose_changes', 'propose_notes', 'propose_sideboard_guide', 'propose_directions']);

/**
 * Reads a proposal back from a tool call. A sideboard plan isn't checked
 * against the deck here: the deck may have changed since, so that's done
 * when it's shown and applied.
 */
export function readProposal(block: { id: string; name: string; input: unknown }): Proposal | null {
  if (!PROPOSAL_TOOLS.has(block.name) || !isObj(block.input)) return null;
  const input = block.input;
  if (block.name === 'propose_notes') {
    const n = parseNotes(input);
    return typeof n === 'string' ? null : { kind: 'notes', id: block.id, ...n };
  }
  if (block.name === 'propose_directions') {
    const d = parseDirections(input.directions);
    return typeof d === 'string' ? null : { kind: 'directions', id: block.id, directions: d };
  }
  if (block.name === 'propose_sideboard_guide') {
    if (!isStr(input.opponent)) return null;
    const lines = (v: unknown) =>
      Array.isArray(v) ? v.filter((l) => isObj(l) && isStr(l.name) && Number.isInteger(l.quantity)).map((l) => ({ name: String(l.name).trim(), quantity: l.quantity as number })) : [];
    return { kind: 'guide', id: block.id, opponent: input.opponent.trim(), in: lines(input.in), out: lines(input.out), notes: typeof input.notes === 'string' ? input.notes.trim() : '' };
  }
  const changes = parseChanges(input.changes);
  if (typeof changes === 'string' || !isStr(input.title)) return null;
  return { kind: 'changes', id: block.id, title: input.title, reason: isStr(input.reason) ? input.reason : '', changes };
}
