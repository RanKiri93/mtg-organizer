// What the collection page works out about each owned card: which decks use
// it, whether there are enough copies for all of them at once, and its price.
import type { Deck, OwnedCard } from '../data/db';
import { OwnedMap } from './owned';
import { sameCardKey, type Card } from './scryfall';
import { isBasicLand, unitPrice } from './wishlist';

export interface DeckUse {
  deckId: string;
  name: string;
  /** Copies in the main deck and sideboard together. */
  quantity: number;
}

export interface CollectionRow {
  row: OwnedCard;
  card?: Card;
  uses: DeckUse[];
  /** Copies every deck wants, added up. Versions of one deck share theirs, so only the hungriest counts. */
  needed: number;
  /** Copies missing to have every deck built at the same time. Never counted for basic lands. */
  short: number;
}

export type CollectionFilter = 'all' | 'used' | 'unused' | 'short';
export type CollectionSort = 'name' | 'price';

export function collectionRows(rows: OwnedCard[], decks: Pick<Deck, 'id' | 'name' | 'main' | 'side' | 'copyOf'>[], cards: Map<string, Card>): CollectionRow[] {
  const uses = new Map<string, DeckUse[]>();
  const family = new Map(decks.map((d) => [d.id, d.copyOf ?? d.id]));
  for (const d of decks) {
    const inDeck = new OwnedMap([...d.main, ...d.side]);
    for (const [key, quantity] of inDeck) if (quantity > 0) uses.set(key, [...(uses.get(key) ?? []), { deckId: d.id, name: d.name, quantity }]);
  }
  const owned = new OwnedMap(rows);
  return rows.map((row) => {
    const card = cards.get(row.key);
    const u = uses.get(sameCardKey(row.name)) ?? [];
    const perFamily = new Map<string, number>();
    for (const x of u) {
      const f = family.get(x.deckId)!;
      perFamily.set(f, Math.max(perFamily.get(f) ?? 0, x.quantity));
    }
    const needed = [...perFamily.values()].reduce((n, x) => n + x, 0);
    return { row, card, uses: u, needed, short: isBasicLand(row.name, card) ? 0 : Math.max(0, needed - (owned.get(row.name) ?? 0)) };
  });
}

const FILTERS: Record<CollectionFilter, (r: CollectionRow) => boolean> = {
  all: () => true,
  used: (r) => r.uses.length > 0,
  unused: (r) => r.uses.length === 0,
  short: (r) => r.short > 0,
};

export const filterRows = (rows: CollectionRow[], filter: CollectionFilter, text = '') => {
  const t = text.trim().toLowerCase();
  return rows.filter((r) => FILTERS[filter](r) && r.row.key.includes(t));
};

/** By name, or dearest copy first with unpriced cards last (dollar prices before euro-only ones, which can't be compared). */
export function sortRows(rows: CollectionRow[], sort: CollectionSort): CollectionRow[] {
  const byName = (a: CollectionRow, b: CollectionRow) => a.row.name.localeCompare(b.row.name);
  if (sort === 'name') return [...rows].sort(byName);
  const rank = (r: CollectionRow) => ({ $: 0, '€': 1, none: 2 })[unitPrice(r.card)?.currency ?? 'none'];
  return [...rows].sort((a, b) => rank(a) - rank(b) || (unitPrice(b.card)?.amount ?? 0) - (unitPrice(a.card)?.amount ?? 0) || byName(a, b));
}
