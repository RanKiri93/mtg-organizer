// Draft editing of a deck's card lists: every edit is one undoable step.
import type { DeckEntry } from './parseDeck';
import { adjust, type Board, type CardChange } from './deckDiff';
import { findCard, sameCardKey } from './scryfall';

export interface Lists {
  main: DeckEntry[];
  side: DeckEntry[];
}

export interface CardRef {
  name: string;
  board: Board;
}

/** "Took this out to put that in": lets the UI and history show one-for-one swaps as pairs. */
export interface SwapPair {
  out: CardRef;
  in: CardRef;
}

interface Snapshot {
  lists: Lists;
  swaps: SwapPair[];
}

export interface DraftState extends Snapshot {
  past: Snapshot[];
  future: Snapshot[];
}

export type DraftAction =
  | { type: 'adjust'; name: string; board: Board; delta: number }
  | { type: 'swap'; out: CardRef; in: CardRef }
  | { type: 'move'; name: string; from: Board }
  | { type: 'apply'; changes: CardChange[] }
  | { type: 'undo' }
  | { type: 'redo' };

export const startDraft = (lists: Lists): DraftState => ({ lists, swaps: [], past: [], future: [] });

const bump = (lists: Lists, name: string, board: Board, delta: number): Lists => ({ ...lists, [board]: adjust(lists[board], name, delta) });
const qty = (lists: Lists, ref: CardRef) => findCard(lists[ref.board], ref.name)?.quantity ?? 0;

function step(state: DraftState, next: Snapshot): DraftState {
  return { ...next, past: [...state.past, { lists: state.lists, swaps: state.swaps }], future: [] };
}

export function draftReducer(state: DraftState, action: DraftAction): DraftState {
  const { lists, swaps } = state;
  switch (action.type) {
    case 'adjust':
      if (action.delta < 0 && qty(lists, action) === 0) return state;
      return step(state, { lists: bump(lists, action.name, action.board, action.delta), swaps });
    case 'swap': {
      if (qty(lists, action.out) === 0) return state;
      const next = bump(bump(lists, action.out.name, action.out.board, -1), action.in.name, action.in.board, 1);
      return step(state, { lists: next, swaps: [...swaps, { out: action.out, in: action.in }] });
    }
    case 'move': {
      const to: Board = action.from === 'main' ? 'side' : 'main';
      return draftReducer(state, { type: 'swap', out: { name: action.name, board: action.from }, in: { name: action.name, board: to } });
    }
    case 'apply': {
      let next = lists;
      for (const c of action.changes) next = bump(next, c.name, c.board, c.delta);
      return step(state, { lists: next, swaps });
    }
    case 'undo': {
      const prev = state.past.at(-1);
      if (!prev) return state;
      return { ...prev, past: state.past.slice(0, -1), future: [{ lists, swaps }, ...state.future] };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return { ...next, past: [...state.past, { lists, swaps }], future: rest };
    }
  }
}

export interface PairedChange {
  out: CardChange;
  in: CardChange;
}

/**
 * Group a diff into swap pairs (where the user swapped and both sides still
 * stand) and the remaining single changes.
 */
export function pairChanges(changes: CardChange[], swaps: SwapPair[]): { pairs: PairedChange[]; singles: CardChange[] } {
  const keyOf = (c: CardRef) => `${c.board}|${sameCardKey(c.name)}`;
  const left = new Map(changes.map((c) => [keyOf(c), c.delta]));
  const tally = new Map<string, PairedChange>();
  for (const s of swaps) {
    const o = keyOf(s.out);
    const i = keyOf(s.in);
    if ((left.get(o) ?? 0) >= 0 || (left.get(i) ?? 0) <= 0) continue;
    left.set(o, left.get(o)! + 1);
    left.set(i, left.get(i)! - 1);
    const key = `${o}>${i}`;
    const p = tally.get(key) ?? { out: { ...s.out, delta: 0 }, in: { ...s.in, delta: 0 } };
    p.out.delta -= 1;
    p.in.delta += 1;
    tally.set(key, p);
  }
  const singles = changes
    .map((c) => ({ ...c, delta: left.get(keyOf(c)) ?? 0 }))
    .filter((c) => c.delta !== 0);
  return { pairs: [...tally.values()], singles };
}
