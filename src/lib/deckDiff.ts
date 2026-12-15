import type { DeckEntry } from './parseDeck';
import { findCard, sameCardKey } from './scryfall';

export type Board = 'main' | 'side';

export interface CardChange {
  name: string;
  board: Board;
  /** Copies added (positive) or removed (negative). */
  delta: number;
}

/** Copies per card, under the first spelling seen. */
export const countCards = (entries: DeckEntry[]) => {
  const m = new Map<string, DeckEntry>();
  for (const e of entries) {
    const key = sameCardKey(e.name);
    const hit = m.get(key);
    m.set(key, { name: hit?.name ?? e.name, quantity: (hit?.quantity ?? 0) + e.quantity });
  }
  return m;
};

function diffBoard(before: DeckEntry[], after: DeckEntry[], board: Board): CardChange[] {
  const a = countCards(before);
  const b = countCards(after);
  const changes: CardChange[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const delta = (b.get(key)?.quantity ?? 0) - (a.get(key)?.quantity ?? 0);
    if (delta) changes.push({ name: (a.get(key) ?? b.get(key))!.name, board, delta });
  }
  // Removals first, then additions; alphabetical within each.
  return changes.sort((x, y) => Math.sign(x.delta) - Math.sign(y.delta) || x.name.localeCompare(y.name));
}

export function diffDeck(before: { main: DeckEntry[]; side: DeckEntry[] }, after: { main: DeckEntry[]; side: DeckEntry[] }): CardChange[] {
  return [...diffBoard(before.main, after.main, 'main'), ...diffBoard(before.side, after.side, 'side')];
}

/** Add `delta` copies of a card to a list, keeping its position; entries may drop to 0 (kept so the UI can show them struck through). */
export function adjust(entries: DeckEntry[], name: string, delta: number): DeckEntry[] {
  const hit = findCard(entries, name);
  if (!hit) return delta > 0 ? [...entries, { name, quantity: delta }] : entries;
  return entries.map((e) => (e === hit ? { ...e, quantity: Math.max(0, e.quantity + delta) } : e));
}

export const withoutEmpty = (entries: DeckEntry[]) => entries.filter((e) => e.quantity > 0);

export const formatChange = (c: CardChange) => `${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)} ${c.name}`;
