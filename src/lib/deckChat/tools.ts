// The deck chat's tools. They run in the browser on the app's own code:
// Scryfall search, card lookup, the castability and land-count checks, and
// proposals the player can apply to their unsaved changes.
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
    ].join('\n'),
  };
}

export async function runTool(env: ToolEnv, name: string, input: unknown): Promise<ToolOutcome> {
  if (!isObj(input)) return { content: 'The tool input should be an object.', isError: true };
  switch (name) {
    case 'search_cards': {
      if (!isStr(input.query)) return { content: 'query must be a non-empty string', isError: true };
      const legal = env.format !== 'other' && !/\b(f|format|legal):/i.test(input.query) ? ` f:${env.format}` : '';
      const cards = (await env.search(`(${input.query})${legal}`)).slice(0, 20);
      if (!cards.length) return { content: `No cards match \`${input.query}${legal}\`.` };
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
    default:
      return { content: `There is no tool called ${name}.`, isError: true };
  }
}

/** A proposal as the UI shows it, read back from the model's tool call. */
export interface Proposal {
  id: string;
  title: string;
  reason: string;
  changes: CardChange[];
}

export function readProposal(block: { id: string; name: string; input: unknown }): Proposal | null {
  if (block.name !== 'propose_changes' || !isObj(block.input)) return null;
  const changes = parseChanges(block.input.changes);
  if (typeof changes === 'string' || !isStr(block.input.title)) return null;
  return { id: block.id, title: block.input.title, reason: isStr(block.input.reason) ? block.input.reason : '', changes };
}
