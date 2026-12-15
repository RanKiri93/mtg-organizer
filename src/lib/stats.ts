import type { Card } from './scryfall';
import type { DeckEntry } from './parseDeck';

export interface ResolvedEntry extends DeckEntry {
  card?: Card;
}

export const isLand = (c?: Card) => !!c && /\bLand\b/.test(c.typeLine.split('//')[0]);

/** Lands under their full name, so a land the deck lists by its front face matches the same land as a candidate. */
export const fullLandNames = (entries: ResolvedEntry[]) => entries.map((e) => (e.card && isLand(e.card) ? { ...e, name: e.card.name } : e));

export const CARD_TYPES = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Battle', 'Land'] as const;
export type CardType = (typeof CARD_TYPES)[number];

export const TYPE_PLURAL: Record<string, string> = {
  Creature: 'Creatures', Planeswalker: 'Planeswalkers', Instant: 'Instants', Sorcery: 'Sorceries',
  Artifact: 'Artifacts', Enchantment: 'Enchantments', Battle: 'Battles', Land: 'Lands', Unknown: 'Unresolved',
};

/** The single type a card is grouped under (first match in CARD_TYPES order). */
export function primaryType(c?: Card): CardType | 'Unknown' {
  if (!c) return 'Unknown';
  const front = c.typeLine.split('//')[0];
  return CARD_TYPES.find((t) => front.includes(t)) ?? 'Unknown';
}

const total = (entries: ResolvedEntry[]) => entries.reduce((n, e) => n + e.quantity, 0);

export interface CurveBucket {
  label: string;
  count: number;
}

/** Non-land mana curve: 0 … 6, then 7+. */
export function manaCurve(entries: ResolvedEntry[]): CurveBucket[] {
  const buckets = Array.from({ length: 8 }, (_, i) => ({ label: i === 7 ? '7+' : String(i), count: 0 }));
  for (const e of entries) {
    if (!e.card || isLand(e.card)) continue;
    buckets[Math.min(7, Math.floor(e.card.cmc))].count += e.quantity;
  }
  // Trim empty buckets from the high end, but keep 0–3 so small decks still read as a curve.
  while (buckets.length > 4 && buckets[buckets.length - 1].count === 0) buckets.pop();
  return buckets;
}

export function averageManaValue(entries: ResolvedEntry[]): number {
  const spells = entries.filter((e) => e.card && !isLand(e.card));
  const n = total(spells);
  return n ? spells.reduce((s, e) => s + e.card!.cmc * e.quantity, 0) / n : 0;
}

export function typeCounts(entries: ResolvedEntry[]): { type: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const t = primaryType(e.card);
    counts.set(t, (counts.get(t) ?? 0) + e.quantity);
  }
  return [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
}

export const COLORS = ['W', 'U', 'B', 'R', 'G'] as const;
export type Color = (typeof COLORS)[number];

/** Colored mana symbols across all mana costs; hybrid symbols count toward each color. */
export function colorPips(entries: ResolvedEntry[]): Record<Color, number> {
  const pips: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const e of entries) {
    for (const symbol of e.card?.manaCost.match(/\{[^}]+\}/g) ?? []) {
      for (const c of COLORS) if (symbol.includes(c)) pips[c] += e.quantity;
    }
  }
  return pips;
}

// --- Probability -----------------------------------------------------------

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  let r = 0;
  for (let i = 1; i <= k; i++) r += Math.log(n - k + i) - Math.log(i);
  return r;
}

/** P(exactly k successes) drawing n cards from a deck of size N holding K successes. */
export function hypergeom(N: number, K: number, n: number, k: number): number {
  return Math.exp(logChoose(K, k) + logChoose(N - K, n - k) - logChoose(N, n));
}

/** P(at least k successes). */
export function atLeast(N: number, K: number, n: number, k = 1): number {
  let p = 0;
  for (let i = k; i <= Math.min(K, n); i++) p += hypergeom(N, K, n, i);
  return Math.min(1, p);
}

/** Cards seen by the given turn: 7 in the opening hand, plus one draw per turn (none on turn 1 on the play). */
export const cardsSeenByTurn = (turn: number, onPlay: boolean) => 7 + turn - (onPlay ? 1 : 0);

export function landDistribution(entries: ResolvedEntry[], handSize = 7): number[] {
  const N = total(entries);
  const lands = total(entries.filter((e) => isLand(e.card)));
  return Array.from({ length: handSize + 1 }, (_, k) => hypergeom(N, lands, handSize, k));
}

export function deckSize(entries: ResolvedEntry[]) {
  return total(entries);
}

export function countWhere(entries: ResolvedEntry[], pred: (e: ResolvedEntry) => boolean) {
  return total(entries.filter(pred));
}

// --- Draw simulation -------------------------------------------------------

export function shuffledLibrary(entries: ResolvedEntry[], random = Math.random): ResolvedEntry[] {
  const lib = entries.flatMap((e) => Array.from({ length: e.quantity }, () => ({ ...e, quantity: 1 })));
  for (let i = lib.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [lib[i], lib[j]] = [lib[j], lib[i]];
  }
  return lib;
}

// --- Headline numbers (for before/after comparisons) -----------------------

export interface KeyNumbers {
  size: number;
  lands: number;
  avgMv: number;
  /** P(2–5 lands in the opening 7). */
  keepable: number;
  /** P(7+ lands in the first 12 cards), see floodRisk. */
  flood: number;
}

export function keyNumbers(entries: ResolvedEntry[]): KeyNumbers {
  const size = deckSize(entries);
  const lands = countWhere(entries, (e) => isLand(e.card));
  const keepable = size >= 7 ? landDistribution(entries).slice(2, 6).reduce((a, b) => a + b, 0) : 0;
  return { size, lands, avgMv: averageManaValue(entries), keepable, flood: floodRisk(entries) };
}

/** The turn the flood check looks at, and how many lands seen by then count as flooding. */
export const FLOOD_TURN = 6;
export const FLOOD_LANDS = 7;

/** P(at least 7 lands in the first 12 cards, i.e. by turn 6 on the play): five spells or fewer to cast. */
export function floodRisk(entries: ResolvedEntry[]): number {
  const N = total(entries);
  const seen = cardsSeenByTurn(FLOOD_TURN, true);
  if (N < seen) return 0;
  return atLeast(N, total(entries.filter((e) => isLand(e.card))), seen, FLOOD_LANDS);
}

/** Non-land counts at mana value 0 … 6 and 7+, always eight buckets (for snapshots and sparklines). */
export function curveCounts(entries: ResolvedEntry[]): number[] {
  const counts = Array<number>(8).fill(0);
  for (const e of entries) if (e.card && !isLand(e.card)) counts[Math.min(7, Math.floor(e.card.cmc))] += e.quantity;
  return counts;
}
