// Land-only mana base suggestions: try 1-for-1 land swaps, score each with the
// castability simulation, and keep the best improvements step by step.
import type { Card } from './scryfall';
import { sameCardKey } from './scryfall';
import { castability, type Castability } from './castability';
import { landModel, reachableColors } from './lands';
import { fit, roleBonus, roleReasons, type Needs } from './deckNeeds';
import { costHalves } from './manaBase';
import { fullLandNames, isLand, type Color, type ResolvedEntry } from './stats';

export interface SuggestOptions {
  /** Highest price for one copy of a card you don't own; null = no limit. */
  maxPrice: number | null;
  /** Spend limit across all copies you'd have to buy; null = no limit. */
  budget: number | null;
  /** Most swaps to make; null = keep going while each swap still helps. */
  maxSwaps: number | null;
  /** Copies you own, by sameCardKey. */
  owned: Record<string, number>;
  ownedOnly: boolean;
  /** Lands never swapped out. */
  locked?: string[];
}

export interface Swap {
  out: string;
  in: string;
  /** Cost of this copy if you don't own a spare. */
  price: number;
  /** Plain reasons: colors it adds, and how it fits the deck's needs. */
  reasons: string[];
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
  /** What the deck wants from its lands beyond colors; breaks near-ties. */
  needs?: Needs;
}

const CAP = 0.97;
const SEARCH_ITERATIONS = 200;
const FINAL_ITERATIONS = 2000;
/** Fit with the deck's needs is worth at most ~2.5 points of castability: a tiebreaker, never a reason to lose real castability. */
const SYNERGY_WEIGHT = 0.025;
const NO_NEEDS: Needs = { list: [], colors: new Set() };
const COLOR_NAME: Record<Color, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };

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

/** With no limit set, the search still can't usefully change more lands than the deck has. */
const landCopies = (entries: ResolvedEntry[]) => entries.reduce((n, e) => n + (e.card && isLand(e.card) ? e.quantity : 0), 0);
const swapLimit = (opts: SuggestOptions, entries: ResolvedEntry[]) => opts.maxSwaps ?? landCopies(entries);

function greedy(start: ResolvedEntry[], ins: Card[], opts: SuggestOptions, focus: Set<string>, weights: Map<string, number>, needs: Needs, progress: () => void): Step {
  const total = (es: ResolvedEntry[]) => score(castability(es, { iterations: SEARCH_ITERATIONS }), focus, weights) + SYNERGY_WEIGHT * fit(es, needs);
  const locked = new Set((opts.locked ?? []).map(sameCardKey));
  let cur: Step = { entries: start, swaps: [], cost: 0, score: total(start) };
  const bought = new Map<string, number>();

  for (let step = 0; step < swapLimit(opts, start); step++) {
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
      const spare = (opts.owned[sameCardKey(c.name)] ?? 0) - inDeck - (bought.get(c.name) ?? 0);
      if (spare > 0) return true;
      if (opts.ownedOnly && !c.typeLine.includes('Basic')) return false;
      const price = c.typeLine.includes('Basic') ? 0 : (c.priceUsd ?? Infinity);
      if (opts.maxPrice !== null && price > opts.maxPrice) return false;
      return opts.budget === null || cur.cost + price <= opts.budget;
    });
    const topIns = [...affordable].sort((a, b) => value(b) - value(a)).slice(0, 10);
    // A few lands that fit the deck's needs, even if they're not the best color fix.
    if (needs.list.length) {
      const fits = affordable.filter((c) => !topIns.includes(c) && roleBonus(landModel(c), needs) > 0);
      topIns.push(...fits.sort((a, b) => roleBonus(landModel(b), needs) - roleBonus(landModel(a), needs) || value(b) - value(a)).slice(0, EXTRA_INS));
    }
    const topOuts = [...new Set(deckLands.filter((e) => !locked.has(sameCardKey(e.name))).map((e) => e.name))]
      .map((n) => deckLands.find((e) => e.name === n)!)
      .sort((a, b) => value(a.card!) - value(b.card!))
      .slice(0, 5);

    let best: Step | null = null;
    for (const inCard of topIns) {
      for (const out of topOuts) {
        if (out.name === inCard.name) continue;
        const next = applySwap(cur.entries, out.name, inCard);
        const s = total(next);
        progress();
        const spare = (opts.owned[sameCardKey(inCard.name)] ?? 0) - (copies.get(inCard.name) ?? 0) - (bought.get(inCard.name) ?? 0) > 0;
        const price = spare || inCard.typeLine.includes('Basic') ? 0 : (inCard.priceUsd ?? 0);
        // Ties go to the cheaper card.
        if (!best || s > best.score + 1e-9 || (Math.abs(s - best.score) < 1e-9 && cur.cost + price < best.cost)) {
          best = { entries: next, swaps: [...cur.swaps, { out: out.name, in: inCard.name, price, reasons: reasonsFor(inCard, out.card!, deficit, models, needs, next) }], cost: cur.cost + price, score: s };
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

const EXTRA_INS = 3;

/** Colors the swap adds where the deck is short, then how it fits the deck's needs. */
function reasonsFor(inCard: Card, outCard: Card, deficit: Map<Color, number>, models: ReturnType<typeof landModel>[], needs: Needs, after: ResolvedEntry[]): string[] {
  const inM = landModel(inCard);
  const outM = landModel(outCard);
  const had = reachableColors(outM, models);
  const gets = reachableColors(inM, models);
  const short = (c: Color) => (deficit.get(c) ?? 0) > 0;
  const colorReasons = [
    ...[...gets].filter((c) => !had.has(c) && short(c)).map((c) => `+${COLOR_NAME[c]}`),
    ...[...had].filter((c) => !gets.has(c) && short(c)).map((c) => `−${COLOR_NAME[c]}`),
  ];
  return [...colorReasons, ...roleReasons(inM, outM, needs, after)];
}

/** Upper bound on simulations (13 lands in × 5 out per step, per run), for a progress bar. */
export const estimateWork = (opts: SuggestOptions, entries: ResolvedEntry[], withBasicsRun: boolean) => swapLimit(opts, entries) * (10 + EXTRA_INS) * 5 * (withBasicsRun ? 2 : 1);

export function suggest(input: SuggestInput, onProgress?: (done: number) => void): Package[] {
  const { candidates, basics, options } = input;
  const entries = fullLandNames(input.entries);
  const needs = input.needs ?? NO_NEEDS;
  let done = 0;
  const progress = () => onProgress?.(++done);

  const baseline = castability(entries, { iterations: FINAL_ITERATIONS });
  const weights = costWeights(entries);
  // Focus on spells below the cap; if everything is castable and the deck has no land needs, there's nothing to fix.
  const focus = new Set(baseline.filter((r) => r.onCurve < CAP).map((r) => `${r.cost}|${r.turn}`));
  if (!focus.size && !needs.list.length) return [];

  const runs: { id: string; title: string; blurb: string; ins: Card[] }[] = [{ id: 'best', title: 'Best fix', blurb: 'The biggest improvement within your limits.', ins: [...candidates, ...basics] }];
  if (basics.length) runs.push({ id: 'basics', title: 'Basics only', blurb: 'Only adds basic lands, so it costs nothing.', ins: basics });

  const packages: Package[] = [];
  const finalScore = (es: ResolvedEntry[]) => {
    const after = castability(es, { iterations: FINAL_ITERATIONS });
    return { after, s: score(after, focus, weights), fit: fit(es, needs) };
  };
  const scoreBefore = score(baseline, focus, weights);
  const totalBefore = scoreBefore + SYNERGY_WEIGHT * fit(entries, needs);

  for (const run of runs) {
    const result = greedy(entries, run.ins, options, focus, weights, needs, progress);
    if (!result.swaps.length) continue;
    const { after, s, fit: f } = finalScore(result.entries);
    if (s + SYNERGY_WEIGHT * f <= totalBefore + 0.005) continue;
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
