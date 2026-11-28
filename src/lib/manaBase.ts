import type { Card } from './scryfall';
import { COLORS, isLand, type Color, type ResolvedEntry } from './stats';
import { canFetch, landModel, reachableColors, type LandModel } from './lands';

// Colored sources a 60-card deck wants to cast a spell on curve about 90% of
// the time, from Frank Karsten's 2022 analysis. Row: turn (mana value);
// column: colored symbols of one color in the cost.
const KARSTEN_60: Record<number, Record<number, number>> = {
  1: { 1: 14 },
  2: { 1: 13, 2: 20 },
  3: { 1: 12, 2: 18, 3: 22 },
  4: { 1: 10, 2: 16, 3: 20, 4: 23 },
  5: { 1: 9, 2: 15, 3: 19, 4: 22 },
  6: { 1: 9, 2: 14, 3: 18, 4: 21 },
};

/** Colors a land can provide in this deck (fetchlands count for every color of every land here they can find). */
export function landColors(card: Card, deckLands: Card[]): Set<Color> {
  return reachableColors(landModel(card), deckLands.map(landModel));
}

/** One land's contribution to a color, with the reason it counts. */
export interface SourceLine {
  name: string;
  quantity: number;
  how: string;
  /** Enters tapped always, or only sometimes. */
  tapped?: 'always' | 'sometimes';
}

export interface ColorNeed {
  color: Color;
  sources: number;
  /** Recommended sources, driven by the most demanding card. */
  need: number;
  card?: string;
  cost?: string;
  breakdown: SourceLine[];
}

const COST_REDUCERS = /\b(delve|convoke|affinity for|improvise)\b/i;

/** Each half of a split/adventure cost: its mana value, colored symbols (hybrid as a choice) and generic part. */
export function costHalves(card: Card): { cost: string; mv: number; pips: Color[][]; generic: number; turn: number }[] {
  const reduced = COST_REDUCERS.test(card.oracleText);
  return card.manaCost.split(' // ').map((cost) => {
    let mv = 0;
    const pips: Color[][] = [];
    for (const [, sym] of cost.matchAll(/\{([^}]+)\}/g)) {
      if (/^\d+$/.test(sym)) mv += Number(sym);
      else if (sym === 'X') continue;
      else {
        mv += 1;
        // Phyrexian mana can be paid with life, so it never needs a source.
        if (sym.includes('P')) continue;
        const options = sym.split('/').filter((s): s is Color => COLORS.includes(s as Color));
        if (options.length) pips.push(options);
      }
    }
    // Delve and friends make the printed mana value meaningless: assume it's cast one turn after its colored mana is up.
    const turn = Math.max(1, reduced ? pips.length + 1 : mv);
    return { cost, mv, pips, generic: Math.max(0, turn - pips.length), turn };
  });
}

function describe(model: LandModel, color: Color, deck: LandModel[]): string {
  if (model.colors.has(color)) return model.card.typeLine.includes('Basic') ? 'basic' : 'taps for it';
  if (model.filter?.includes(color)) return 'filter land: needs another land to pay its cost';
  if (model.fetch) {
    const targets = deck.filter((t) => canFetch(model.fetch!, t.card) && t.colors.has(color)).map((t) => t.card.name);
    return `fetches ${[...new Set(targets)].join(' or ')}${model.fetch.tapped ? ' (tapped)' : ''}`;
  }
  return '';
}

export function manaBase(entries: ResolvedEntry[]): ColorNeed[] {
  const lands = entries.filter((e) => e.card && isLand(e.card)).map((e) => ({ e, model: landModel(e.card!) }));
  const deck = lands.map((l) => l.model);
  const breakdown = Object.fromEntries(COLORS.map((c) => [c, [] as SourceLine[]])) as Record<Color, SourceLine[]>;
  for (const { e, model } of lands) {
    const tapped = model.tapped.kind === 'always' ? 'always' : model.tapped.kind === 'fast' || model.tapped.kind === 'check' ? 'sometimes' : model.fetch?.tapped ? 'always' : undefined;
    for (const c of reachableColors(model, deck)) breakdown[c].push({ name: e.name, quantity: e.quantity, how: describe(model, c, deck), tapped });
  }
  const sources = (c: Color) => breakdown[c].reduce((n, l) => n + l.quantity, 0);

  const needs = new Map<Color, ColorNeed>();
  for (const e of entries) {
    if (!e.card || isLand(e.card)) continue;
    for (const half of costHalves(e.card)) {
      const perColor = new Map<Color, number>();
      for (const p of half.pips) if (p.length === 1) perColor.set(p[0], (perColor.get(p[0]) ?? 0) + 1);
      const turn = Math.min(6, half.turn);
      for (const [c, n] of perColor) {
        const need = KARSTEN_60[turn][Math.min(n, turn, 4)] ?? 0;
        const prev = needs.get(c);
        if (!prev || need > prev.need) needs.set(c, { color: c, sources: sources(c), need, card: e.name, cost: half.cost, breakdown: breakdown[c].sort((a, b) => b.quantity - a.quantity) });
      }
    }
  }
  return COLORS.filter((c) => needs.has(c)).map((c) => needs.get(c)!);
}
