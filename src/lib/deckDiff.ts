import type { DeckEntry } from './parseDeck';

export type Board = 'main' | 'side';

export interface CardChange {
  name: string;
  board: Board;
  /** Copies added (positive) or removed (negative). */
  delta: number;
}

const totals = (entries: DeckEntry[]) => {
  const m = new Map<string, number>();
  for (const e of entries) m.set(e.name, (m.get(e.name) ?? 0) + e.quantity);
  return m;
};

function diffBoard(before: DeckEntry[], after: DeckEntry[], board: Board): CardChange[] {
  const a = totals(before);
  const b = totals(after);
  const changes: CardChange[] = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const delta = (b.get(name) ?? 0) - (a.get(name) ?? 0);
    if (delta) changes.push({ name, board, delta });
  }
  // Removals first, then additions; alphabetical within each.
  return changes.sort((x, y) => Math.sign(x.delta) - Math.sign(y.delta) || x.name.localeCompare(y.name));
}

export function diffDeck(before: { main: DeckEntry[]; side: DeckEntry[] }, after: { main: DeckEntry[]; side: DeckEntry[] }): CardChange[] {
  return [...diffBoard(before.main, after.main, 'main'), ...diffBoard(before.side, after.side, 'side')];
}

/** Add `delta` copies of a card to a list, keeping its position; entries may drop to 0 (kept so the UI can show them struck through). */
export function adjust(entries: DeckEntry[], name: string, delta: number): DeckEntry[] {
  const i = entries.findIndex((e) => e.name === name);
  if (i === -1) return delta > 0 ? [...entries, { name, quantity: delta }] : entries;
  return entries.map((e, j) => (j === i ? { ...e, quantity: Math.max(0, e.quantity + delta) } : e));
}

export const withoutEmpty = (entries: DeckEntry[]) => entries.filter((e) => e.quantity > 0);

export const formatChange = (c: CardChange) => `${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)} ${c.name}`;
