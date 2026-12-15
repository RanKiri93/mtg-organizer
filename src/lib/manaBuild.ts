// Build a mana base from the nonbasic lands you have: fill the rest with
// basics, then rebalance by simulation. Nonbasics are preferred; one is only
// dropped for a basic when that clearly casts the deck's spells better.
import type { Card } from './scryfall';
import { castability, type Castability } from './castability';
import { costHalves } from './manaBase';
import { landModel } from './lands';
import { fullLandNames, isLand, type ResolvedEntry } from './stats';

export interface PoolLand {
  card: Card;
  /** Copies available to use. */
  max: number;
}

export interface BuildInput {
  entries: ResolvedEntry[];
  pool: PoolLand[];
  /** Basic lands for the deck's colors. */
  basics: Card[];
  landCount: number;
}

export interface LandLine {
  name: string;
  quantity: number;
  /** Copies in the deck now, for showing the difference. */
  current: number;
  basic: boolean;
}

export interface BuildResult {
  lands: LandLine[];
  /** Pool lands left out (fully or partly), with the copies dropped. */
  dropped: { name: string; quantity: number }[];
  before: Castability[];
  after: Castability[];
  scoreBefore: number;
  scoreAfter: number;
}

const CAP = 0.97;
const SEARCH_ITERATIONS = 300;
const FINAL_ITERATIONS = 2000;
/** A basic must beat a nonbasic by this much to replace it: nonbasics are preferred. */
const DROP_MARGIN = 0.015;
/** Gain needed to keep moving basics around (about the sampling noise at this size). */
const MOVE_MARGIN = 0.004;

type Config = Map<string, { card: Card; quantity: number }>;

const keyOf = (r: Castability) => `${r.cost}|${r.turn}`;

function weightsFor(entries: ResolvedEntry[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) {
    if (!e.card || isLand(e.card)) continue;
    for (const h of costHalves(e.card)) {
      if (!h.pips.length) continue;
      const k = `${h.cost}|${Math.min(h.turn, 8)}`;
      m.set(k, (m.get(k) ?? 0) + e.quantity);
    }
  }
  return m;
}

/** Copy-weighted mean castability over every colored spell, capped so near-certain spells don't dominate. */
export function deckScore(results: Castability[], weights: Map<string, number>): number {
  let total = 0;
  let w = 0;
  const seen = new Set<string>();
  for (const r of results) {
    const k = keyOf(r);
    if (seen.has(k)) continue;
    seen.add(k);
    const weight = weights.get(k) ?? 1;
    total += Math.min(r.onCurve, CAP) * weight;
    w += weight;
  }
  return w ? total / w : 1;
}

const toEntries = (spells: ResolvedEntry[], config: Config): ResolvedEntry[] => [
  ...spells,
  ...[...config.values()].filter((l) => l.quantity > 0).map((l) => ({ name: l.card.name, quantity: l.quantity, card: l.card })),
];

const clone = (c: Config): Config => new Map([...c].map(([k, v]) => [k, { ...v }]));

/** Untapped, multicolor lands first: the order nonbasics are used when the pool is bigger than the land count. */
function preference(card: Card): number {
  const m = landModel(card);
  const untapped = m.tapped.kind === 'never' || m.tapped.kind === 'shock' || m.tapped.kind === 'fast' ? 2 : m.tapped.kind === 'check' ? 1 : 0;
  return untapped * 10 + m.colors.size + (m.fetch ? 3 : 0) + (m.filter ? 1 : 0);
}

/** Split `n` basics across types in proportion to how many colored symbols the spells use. */
function initialBasics(spells: ResolvedEntry[], basics: Card[], n: number): Map<string, number> {
  const share = new Map<string, number>();
  for (const b of basics) {
    const color = [...landModel(b).colors][0];
    let pips = 0;
    for (const e of spells) for (const h of e.card ? costHalves(e.card) : []) pips += h.pips.filter((p) => p.includes(color)).length * e.quantity;
    share.set(b.name, pips || 1);
  }
  const total = [...share.values()].reduce((a, b) => a + b, 0);
  const counts = new Map(basics.map((b) => [b.name, Math.floor((share.get(b.name)! / total) * n)]));
  // Largest remainders get the leftovers.
  let left = n - [...counts.values()].reduce((a, b) => a + b, 0);
  const byRemainder = [...basics].sort((a, b) => ((share.get(b.name)! / total) * n) % 1 - ((share.get(a.name)! / total) * n) % 1);
  for (let i = 0; left > 0; i = (i + 1) % byRemainder.length, left--) counts.set(byRemainder[i].name, counts.get(byRemainder[i].name)! + 1);
  return counts;
}

export function buildManaBase(input: BuildInput, onProgress?: (done: number) => void): BuildResult | null {
  const { pool, basics, landCount } = input;
  const entries = fullLandNames(input.entries);
  if (!basics.length && !pool.length) return null;
  let done = 0;
  const tick = () => onProgress?.(++done);

  const spells = entries.filter((e) => !(e.card && isLand(e.card)) && e.quantity > 0);
  const currentLands = new Map(entries.filter((e) => e.card && isLand(e.card)).map((e) => [e.name, e.quantity]));
  const weights = weightsFor(spells);
  const evaluate = (c: Config) => {
    tick();
    return deckScore(castability(toEntries(spells, c), { iterations: SEARCH_ITERATIONS }), weights);
  };

  // Start: preferred nonbasics up to the land count, basics for the rest.
  const config: Config = new Map();
  let room = landCount;
  for (const p of [...pool].sort((a, b) => preference(b.card) - preference(a.card))) {
    const q = Math.min(p.max, room);
    if (q > 0) config.set(p.card.name, { card: p.card, quantity: q });
    room -= q;
  }
  if (basics.length) for (const [name, q] of initialBasics(spells, basics, room)) config.set(name, { card: basics.find((b) => b.name === name)!, quantity: q });

  let cur = config;
  let curScore = evaluate(cur);
  const poolMax = new Map(pool.map((p) => [p.card.name, p.max]));
  const isBasic = (name: string) => basics.some((b) => b.name === name);

  for (let round = 0; round < 15; round++) {
    let best: { c: Config; s: number } | null = null;
    const consider = (c: Config, margin: number) => {
      const s = evaluate(c);
      if (s > curScore + margin && (!best || s > best.s)) best = { c, s };
    };
    const move = (from: string, to: string, card: Card) => {
      const c = clone(cur);
      c.get(from)!.quantity -= 1;
      const t = c.get(to);
      if (t) t.quantity += 1;
      else c.set(to, { card, quantity: 1 });
      return c;
    };

    // 1. Rebalance basics.
    for (const a of basics) for (const b of basics) if (a !== b && (cur.get(a.name)?.quantity ?? 0) > 0) consider(move(a.name, b.name, b), MOVE_MARGIN);
    // 2. Drop a nonbasic copy for a basic, only for a clear gain.
    for (const [name, l] of cur) if (!isBasic(name) && l.quantity > 0) for (const b of basics) consider(move(name, b.name, b), DROP_MARGIN);
    // 3. Bring a pool land back in place of a basic if it costs almost nothing.
    for (const p of pool) {
      if ((cur.get(p.card.name)?.quantity ?? 0) >= (poolMax.get(p.card.name) ?? 0)) continue;
      for (const b of basics) if ((cur.get(b.name)?.quantity ?? 0) > 0) consider(move(b.name, p.card.name, p.card), -MOVE_MARGIN);
    }

    const chosen = best as { c: Config; s: number } | null;
    if (!chosen) break;
    cur = chosen.c;
    curScore = chosen.s;
  }

  const before = castability(entries, { iterations: FINAL_ITERATIONS });
  const after = castability(toEntries(spells, cur), { iterations: FINAL_ITERATIONS });
  const names = new Set([...cur.keys(), ...currentLands.keys()]);
  const lands: LandLine[] = [...names]
    .map((name) => ({ name, quantity: cur.get(name)?.quantity ?? 0, current: currentLands.get(name) ?? 0, basic: isBasic(name) || /^(Plains|Island|Swamp|Mountain|Forest|Wastes)$/.test(name) }))
    .filter((l) => l.quantity > 0 || l.current > 0)
    .sort((a, b) => Number(a.basic) - Number(b.basic) || b.quantity - a.quantity || a.name.localeCompare(b.name));
  const dropped = pool.map((p) => ({ name: p.card.name, quantity: p.max - (cur.get(p.card.name)?.quantity ?? 0) })).filter((d) => d.quantity > 0);

  return { lands, dropped, before, after, scoreBefore: deckScore(before, weightsFor(entries)), scoreAfter: deckScore(after, weights) };
}
