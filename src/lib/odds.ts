// The odds of drawing a combination: at least so many cards from each of a few
// groups ("one of these eight one-drops, and three lands"). Exact, not simulated.
import { findCard } from './scryfall';
import { hypergeom, isLand, type ResolvedEntry } from './stats';

/** Stands for every land in the deck, among a group's cards. */
export const ANY_LAND = 'any:land';

export interface OddsGroup {
  /** Card names, or ANY_LAND. Any of them will do. */
  cards: string[];
  /** How many of them to find. */
  need: number;
}

export const MAX_GROUPS = 3;
export const MAX_NEED = 5;

/** Copies in the deck of one of a group's picks. */
export function copiesOf(entries: ResolvedEntry[], pick: string): number {
  if (pick === ANY_LAND) return entries.filter((e) => isLand(e.card)).reduce((n, e) => n + e.quantity, 0);
  return findCard(entries, pick)?.quantity ?? 0;
}

/**
 * P(the first `seen` cards hold enough of every group). A card that fits two
 * groups counts for only one of them at a time, as it does in a game.
 */
export function comboOdds(entries: ResolvedEntry[], groups: OddsGroup[], seen: number): number {
  const N = entries.reduce((n, e) => n + e.quantity, 0);
  // Cards that fit the same groups are interchangeable: count them together, by a bit for each group.
  const kinds = new Map<number, number>();
  const picked = groups.map((g) => new Set(g.cards.flatMap((c) => (c === ANY_LAND ? entries.filter((e) => isLand(e.card)) : (findCard(entries, c) ?? [])))));
  for (const e of entries) {
    const fits = picked.reduce((bits, set, i) => (set.has(e) ? bits | (1 << i) : bits), 0);
    if (fits) kinds.set(fits, (kinds.get(fits) ?? 0) + e.quantity);
  }
  const list = [...kinds];
  const drawn = list.map(() => 0);

  // Every set of groups must have as many cards fitting it as it needs in all (Hall's marriage theorem).
  const enough = () => {
    for (let set = 1; set < 1 << groups.length; set++) {
      const need = groups.reduce((n, g, i) => (set & (1 << i) ? n + g.need : n), 0);
      const have = list.reduce((n, [fits], i) => (fits & set ? n + drawn[i] : n), 0);
      if (have < need) return false;
    }
    return true;
  };

  /** The odds from here on, with `left` cards still to see out of the `pool` not yet settled. */
  const from = (i: number, left: number, pool: number): number => {
    if (enough()) return 1;
    if (i === list.length) return 0;
    const copies = list[i][1];
    let p = 0;
    // When the rest of the pool can't fill the cards left to see, some of these must be among them.
    for (let k = Math.max(0, left - (pool - copies)); k <= Math.min(copies, left); k++) {
      drawn[i] = k;
      p += hypergeom(pool, copies, left, k) * from(i + 1, left - k, pool - copies);
    }
    drawn[i] = 0;
    return p;
  };
  return Math.min(1, from(0, Math.min(seen, N), N));
}

// --- Remembering what was asked, per deck, on this device --------------------

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const storageKey = (deckId: string) => `deck-odds:${deckId}`;

const readable = (x: unknown): x is OddsGroup => {
  const g = x as Partial<OddsGroup> | null;
  return !!g && Array.isArray(g.cards) && g.cards.every((c) => typeof c === 'string') && Number.isInteger(g.need) && g.need! >= 1 && g.need! <= MAX_NEED;
};

export function loadOdds(deckId: string, store?: Store): OddsGroup[] | undefined {
  try {
    const kept: unknown = JSON.parse((store ?? localStorage).getItem(storageKey(deckId)) ?? 'null');
    return Array.isArray(kept) && kept.length > 0 && kept.length <= MAX_GROUPS && kept.every(readable) ? kept : undefined;
  } catch {
    return undefined;
  }
}

export function storeOdds(deckId: string, groups: OddsGroup[], store?: Store) {
  try {
    (store ?? localStorage).setItem(storageKey(deckId), JSON.stringify(groups));
  } catch {
    // Not remembered, then; the odds still work.
  }
}
