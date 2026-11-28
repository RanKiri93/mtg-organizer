// Land-only mana base suggestions: try 1-for-1 land swaps, score each with the
// castability simulation, and keep the best improvements step by step.
import type { Card } from './scryfall';
import { cardKey } from './scryfall';
import { castability, type Castability } from './castability';
import { landModel, reachableColors } from './lands';
import { costHalves } from './manaBase';
import { isLand, type Color, type ResolvedEntry } from './stats';

export interface SuggestOptions {
  /** Highest price for one copy of a card you don't own; null = no limit. */
  maxPrice: number | null;
  /** Spend limit across all copies you'd have to buy; null = no limit. */
  budget: number | null;
  maxSwaps: number;
  /** Copies you own, by cardKey. */
  owned: Record<string, number>;
  ownedOnly: boolean;
}

export interface Swap {
  out: string;
  in: string;
  /** Cost of this copy if you don't own a spare. */
  price: number;
}

export interface Package {
  id: string;
  title: string;
  blurb: string;
  swaps: Swap[];
  cost: number;
  before: Castability[];
  after: Castability[];
  /** Copy-weighted average castability of the spells that need help, before and after. */
  scoreBefore: number;
  scoreAfter: number;
}

export interface SuggestInput {
  entries: ResolvedEntry[];
  /** Nonbasic land candidates already filtered to the chosen categories. */
  candidates: Card[];
  /** Basic lands that may be swapped in (empty when basics aren't allowed). */
  basics: Card[];
  options: SuggestOptions;
}

const CAP = 0.97;
const SEARCH_ITERATIONS = 200;
const FINAL_ITERATIONS = 2000;

const copiesOf = (entries: ResolvedEntry[]) => new Map(entries.map((e) => [e.name, e.quantity]));

function applySwap(entries: ResolvedEntry[], out: string, inCard: Card): ResolvedEntry[] {
  let found = false;
  const next = entries
    .map((e) => {
      if (e.name === out) return { ...e, quantity: e.quantity - 1 };
      if (e.name === inCard.name) {
        found = true;
        return { ...e, quantity: e.quantity + 1 };
      }
      return e;
    })
    .filter((e) => e.quantity > 0);
  return found ? next : [...next, { name: inCard.name, quantity: 1, card: inCard }];
}

/** Copy-weighted mean castability (capped, so we don't chase perfection) over the focus costs. */
function score(results: Castability[], focus: Set<string>, weights: Map<string, number>): number {
  let total = 0;
  let w = 0;
  for (const r of results) {
    const k = `${r.cost}|${r.turn}`;
    if (!focus.has(k)) continue;
    const weight = weights.get(k) ?? 1;
    total += Math.min(r.onCurve, CAP) * weight;
    w += weight;
  }
  return w ? total / w : 1;
}

/** Copies per spell cost, used to weight the score. */
function costWeights(entries: ResolvedEntry[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) {
    if (!e.card || isLand(e.card)) continue;
    for (const h of costHalves(e.card)) if (h.pips.length) m.set(`${h.cost}|${Math.min(h.turn, 8)}`, (m.get(`${h.cost}|${Math.min(h.turn, 8)}`) ?? 0) + e.quantity);
  }
  return m;
}

/** How much each color is holding the deck back: shortfall below the cap, weighted by copies. */
function colorDeficit(results: Castability[], entries: ResolvedEntry[]): Map<Color, number> {
  const byName = new Map(entries.map((e) => [e.card?.name.split(' // ')[0] ?? e.name, e]));
  const d = new Map<Color, number>();
  for (const r of results) {
    const gap = Math.max(0, CAP - r.onCurve);
    if (!gap) continue;
    const e = byName.get(r.name.split(' (')[0]) ?? byName.get(r.name);
    for (const sym of r.cost.match(/\{[^}]+\}/g) ?? []) for (const c of 'WUBRG') if (sym.includes(c)) d.set(c as Color, (d.get(c as Color) ?? 0) + gap * (e?.quantity ?? 1));
  }
  return d;
}

interface Step {
  entries: ResolvedEntry[];
  swaps: Swap[];
  cost: number;
  score: number;
}

function greedy(start: ResolvedEntry[], ins: Card[], opts: SuggestOptions, focus: Set<string>, weights: Map<string, number>, progress: () => void): Step {
  let cur: Step = { entries: start, swaps: [], cost: 0, score: score(castability(start, { iterations: SEARCH_ITERATIONS }), focus, weights) };
  const bought = new Map<string, number>();

  for (let step = 0; step < opts.maxSwaps; step++) {
    const results = castability(cur.entries, { iterations: SEARCH_ITERATIONS });
    const deficit = colorDeficit(results, cur.entries);
    const deckLands = cur.entries.filter((e) => e.card && isLand(e.card));
    const models = deckLands.map((e) => landModel(e.card!));
    const copies = copiesOf(cur.entries);
    const value = (card: Card) => {
      const m = landModel(card);
      const colors = reachableColors(m, models);
      let v = 0;
      for (const c of colors) v += deficit.get(c) ?? 0;
      const untapped = m.tapped.kind === 'never' || m.tapped.kind === 'shock' || m.tapped.kind === 'fast';
      return v + (untapped ? 0.05 : 0);
    };

    // Prune: the lands that help the short colors most, and the lands that help least.
    const affordable = ins.filter((c) => {
      const inDeck = copies.get(c.name) ?? 0;
      if (!c.typeLine.includes('Basic') && inDeck >= 4) return false;
      const spare = (opts.owned[cardKey(c.name)] ?? 0) - inDeck - (bought.get(c.name) ?? 0);
      if (spare > 0) return true;
      if (opts.ownedOnly && !c.typeLine.includes('Basic')) return false;
      const price = c.typeLine.includes('Basic') ? 0 : (c.priceUsd ?? Infinity);
      if (opts.maxPrice !== null && price > opts.maxPrice) return false;
      return opts.budget === null || cur.cost + price <= opts.budget;
    });
    const topIns = [...affordable].sort((a, b) => value(b) - value(a)).slice(0, 10);
    const topOuts = [...new Set(deckLands.map((e) => e.name))]
      .map((n) => deckLands.find((e) => e.name === n)!)
      .sort((a, b) => value(a.card!) - value(b.card!))
      .slice(0, 5);

    let best: Step | null = null;
    for (const inCard of topIns) {
      for (const out of topOuts) {
        if (out.name === inCard.name) continue;
        const next = applySwap(cur.entries, out.name, inCard);
        const s = score(castability(next, { iterations: SEARCH_ITERATIONS }), focus, weights);
        progress();
        const spare = (opts.owned[cardKey(inCard.name)] ?? 0) - (copies.get(inCard.name) ?? 0) - (bought.get(inCard.name) ?? 0) > 0;
        const price = spare || inCard.typeLine.includes('Basic') ? 0 : (inCard.priceUsd ?? 0);
        // Ties go to the cheaper card.
        if (!best || s > best.score + 1e-9 || (Math.abs(s - best.score) < 1e-9 && cur.cost + price < best.cost)) {
          best = { entries: next, swaps: [...cur.swaps, { out: out.name, in: inCard.name, price }], cost: cur.cost + price, score: s };
        }
      }
    }
    // Stop when nothing beats the current list by a meaningful margin (noise at this sample size is ~1 point).
    if (!best || best.score < cur.score + 0.01) break;
    const last = best.swaps[best.swaps.length - 1];
    if (last.price > 0) bought.set(last.in, (bought.get(last.in) ?? 0) + 1);
    cur = best;
  }
  return cur;
}

/** Upper bound on simulations (10 lands in × 5 out per step, per run), for a progress bar. */
export const estimateWork = (opts: SuggestOptions, withBasicsRun: boolean) => opts.maxSwaps * 50 * (withBasicsRun ? 2 : 1);

export function suggest(input: SuggestInput, onProgress?: (done: number) => void): Package[] {
  const { entries, candidates, basics, options } = input;
  let done = 0;
  const progress = () => onProgress?.(++done);

  const baseline = castability(entries, { iterations: FINAL_ITERATIONS });
  const weights = costWeights(entries);
  // Focus on spells below the cap; if everything is fine, there's nothing to fix.
  const focus = new Set(baseline.filter((r) => r.onCurve < CAP).map((r) => `${r.cost}|${r.turn}`));
  if (!focus.size) return [];

  const runs: { id: string; title: string; blurb: string; ins: Card[] }[] = [{ id: 'best', title: 'Best fix', blurb: 'The biggest improvement within your limits.', ins: [...candidates, ...basics] }];
  if (basics.length) runs.push({ id: 'basics', title: 'Basics only', blurb: 'Only adds basic lands, so it costs nothing.', ins: basics });

  const packages: Package[] = [];
  const finalScore = (es: ResolvedEntry[]) => {
    const after = castability(es, { iterations: FINAL_ITERATIONS });
    return { after, s: score(after, focus, weights) };
  };
  const scoreBefore = score(baseline, focus, weights);

  for (const run of runs) {
    const result = greedy(entries, run.ins, options, focus, weights, progress);
    if (!result.swaps.length) continue;
    const { after, s } = finalScore(result.entries);
    if (s <= scoreBefore + 0.005) continue;
    packages.push({ id: run.id, title: run.title, blurb: run.blurb, swaps: result.swaps, cost: result.cost, before: baseline, after, scoreBefore, scoreAfter: s });
    // The first step of a multi-swap fix is a useful smaller option on its own.
    if (run.id === 'best' && result.swaps.length > 1) {
      const one = applySwap(entries, result.swaps[0].out, [...candidates, ...basics].find((c) => c.name === result.swaps[0].in)!);
      const single = finalScore(one);
      packages.push({ id: 'single', title: 'Quickest fix', blurb: 'The single swap that helps most.', swaps: [result.swaps[0]], cost: result.swaps[0].price, before: baseline, after: single.after, scoreBefore, scoreAfter: single.s });
    }
  }
  // Drop duplicates (e.g. when the best fix is already basics only).
  const seen = new Set<string>();
  return packages.filter((p) => {
    const k = p.swaps.map((s) => `${s.out}>${s.in}`).sort().join(',');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
