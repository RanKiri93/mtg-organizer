// Two decks side by side: which cards differ, how much they share, and which
// other deck is the most natural one to compare with.
import type { Deck } from '../data/db';
import { countCards, type Board } from './deckDiff';
import type { DeckEntry } from './parseDeck';
import { isBasicLand } from './wishlist';

type DeckLists = Pick<Deck, 'main' | 'side'>;

export interface CompareRow {
  name: string;
  /** Copies in the first deck. */
  a: number;
  /** Copies in the second deck. */
  b: number;
}

/** Every card on one board of either deck: the ones the first deck has more of, then the second, then the equal ones. */
export function compareBoard(a: DeckLists, b: DeckLists, board: Board): CompareRow[] {
  const ca = countCards(a[board]);
  const cb = countCards(b[board]);
  return [...new Set([...ca.keys(), ...cb.keys()])]
    .map((key) => ({ name: (ca.get(key) ?? cb.get(key))!.name, a: ca.get(key)?.quantity ?? 0, b: cb.get(key)?.quantity ?? 0 }))
    .filter((r) => r.a || r.b)
    .sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
}
const rank = (r: CompareRow) => (r.a > r.b ? 0 : r.a < r.b ? 1 : 2);

/** Copies two card lists have in common. */
export function sharedCopies(a: DeckEntry[], b: DeckEntry[]): number {
  const cb = countCards(b);
  return [...countCards(a)].reduce((n, [key, e]) => n + Math.min(e.quantity, cb.get(key)?.quantity ?? 0), 0);
}

/** The other decks, most alike first. Basic lands don't count: they say little about whether two decks are related. */
export function closestDecks<T extends DeckLists & { id: string }>(deck: DeckLists & { id: string }, decks: T[]): T[] {
  const spells = (d: DeckLists) => [...d.main, ...d.side].filter((e) => !isBasicLand(e.name));
  const mine = spells(deck);
  return decks
    .filter((d) => d.id !== deck.id)
    .map((d) => ({ d, n: sharedCopies(mine, spells(d)) }))
    .sort((x, y) => y.n - x.n)
    .map((x) => x.d);
}

/** A free name for a copy: "Burn (copy)", then "Burn (copy 2)"; copying a copy doesn't pile the endings up. */
export function copyName(name: string, taken: string[]): string {
  const base = name.replace(/ \(copy(?: \d+)?\)$/, '');
  const used = new Set(taken.map((n) => n.toLowerCase()));
  for (let i = 1; ; i++) {
    const candidate = `${base} (copy${i > 1 ? ` ${i}` : ''})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
