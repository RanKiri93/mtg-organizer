// How many lands a deck "should" run, from its curve: Frank Karsten's 2022
// regression on tournament decklists (as reported by secondary sources):
//   60 cards:  19.59 + 1.90 × avg MV − 0.28 × (cheap ramp + cheap card draw)
//   Commander: 31.42 + 3.13 × avg MV − 0.28 × (cheap ramp + cheap card draw)
// Modal double-faced cards with a land back count as part of a land. Limited
// (40-card) decks scale the 60-card line by 2/3. It's a rule of thumb, so the verdict is
// soft and only shows outside a tolerance.
import { averageManaValue, deckSize, isLand, type ResolvedEntry } from './stats';
import type { Card } from './scryfall';
import { findNeeds } from './deckNeeds';

/** Karsten's MDFC weights: an untapped land back is most of a land, a tapped one a bit over a third. */
const MDFC_UNTAPPED = 0.74;
const MDFC_TAPPED = 0.38;
/** Each cheap ramp or card-draw spell replaces about this much of a land. */
const ACCEL_WEIGHT = 0.28;
/** Mana Crypt, Sol Ring: a whole land each. */
const FAST_MANA_WEIGHT = 1;

/** The land back of a modal double-faced card (e.g. Emeria's Call // Emeria, Shattered Skyclave), or null. */
export function mdfcLandBack(card: Card): 'untapped' | 'tapped' | null {
  const faces = card.typeLine.split('//');
  if (faces.length < 2 || isLand(card) || !/\bLand\b/.test(faces[faces.length - 1])) return null;
  const text = card.oracleText.split(' // ').at(-1) ?? '';
  // Mythic MDFCs ask for 3 life to enter untapped; the rest just enter tapped.
  return /enters tapped|enters the battlefield tapped/i.test(text) && !/pay 3 life/i.test(text) ? 'tapped' : 'untapped';
}

/** How much a cheap spell stands in for a land: 0 if it doesn't. */
export function accelWeight(card: Card): number {
  if (isLand(card) || mdfcLandBack(card) || card.cmc > 2) return 0;
  const text = card.oracleText;
  if (card.cmc <= 1 && /\badd \{C\}\{C\}/i.test(text) && /Artifact/.test(card.typeLine)) return FAST_MANA_WEIGHT;
  // Mana creatures and rocks, and spells that fetch a land.
  if (/\{T\}[^.]*: add /i.test(text) || /search your library for [^.]*\blands? cards?\b/i.test(text)) return ACCEL_WEIGHT;
  // Cantrips and cheap draw. Only instants, sorceries and artifacts: creatures with a
  // "whenever … draw a card" line are rarely cast for the card.
  if (/\b(Instant|Sorcery|Artifact)\b/.test(card.typeLine) && /\bdraws? (a|two|three) cards?\b|\binvestigate\b/i.test(text) && !/each player draws/i.test(text)) return ACCEL_WEIGHT;
  return 0;
}

export type LandVerdict = 'few' | 'ok' | 'many';

export interface LandCount {
  /** Real lands in the deck. */
  lands: number;
  /** Lands plus the land share of MDFCs. */
  effective: number;
  /** MDFCs with a land back, in copies. */
  mdfcs: number;
  /** Copies of cheap ramp/draw that lower the target. */
  accel: number;
  /** What the formula asks for, unrounded. */
  target: number;
  /** The range we don't comment on, rounded to whole lands. */
  low: number;
  high: number;
  verdict: LandVerdict;
  /** Whole lands outside the range (positive), 0 when ok. */
  off: number;
  /** Why the high end was raised, if it was. */
  allowance?: string;
  commander: boolean;
  /** A 40-card deck: the 60-card line scaled by 2/3. */
  limited: boolean;
}

/** null when the deck is too small or has no spells to read a curve from. */
export function landCount(entries: ResolvedEntry[], format = 'other'): LandCount | null {
  const size = deckSize(entries);
  const spells = entries.filter((e) => e.card && !isLand(e.card));
  if (size < 30 || spells.reduce((n, e) => n + e.quantity, 0) < 10) return null;

  let lands = 0, mdfcLand = 0, mdfcs = 0, accel = 0, accelCopies = 0;
  for (const e of entries) {
    if (!e.card) continue;
    if (isLand(e.card)) {
      lands += e.quantity;
      continue;
    }
    const back = mdfcLandBack(e.card);
    if (back) {
      mdfcs += e.quantity;
      mdfcLand += e.quantity * (back === 'untapped' ? MDFC_UNTAPPED : MDFC_TAPPED);
    }
    const w = accelWeight(e.card);
    if (w) {
      accel += w * e.quantity;
      accelCopies += e.quantity;
    }
  }

  const avg = averageManaValue(entries);
  const commander = format === 'commander' || size >= 90;
  // Snap to the usual sizes, so adding a 61st card doesn't move the target.
  const limited = !commander && size <= 50;
  const scale = limited ? 40 / 60 : 1;
  const target = commander ? 31.42 + 3.13 * avg - accel : (19.59 + 1.9 * avg) * scale - accel;
  const tol = commander ? 2.5 : 1.5;

  // Lands-matter decks want more lands than their curve says.
  const needs = findNeeds(entries);
  const landMatters = needs.find((n) => n.id === 'landfall' || n.id === 'landsDie');
  const extra = landMatters ? (commander ? 3 : 2) : 0;

  const effective = lands + mdfcLand;
  const low = Math.round(target - tol);
  const high = Math.round(target + tol + extra);
  const verdict: LandVerdict = effective < target - tol - 0.25 ? 'few' : effective > target + tol + extra + 0.25 ? 'many' : 'ok';
  const off = verdict === 'many' ? Math.max(1, Math.round(effective - (target + extra))) : verdict === 'few' ? Math.max(1, Math.round(target - effective)) : 0;
  return {
    lands,
    effective,
    mdfcs,
    accel: accelCopies,
    target,
    low,
    high,
    verdict,
    off,
    allowance: landMatters ? `${landMatters.id === 'landfall' ? 'Landfall' : 'Sacrifices lands'}, so a few extra lands are fine` : undefined,
    commander,
    limited,
  };
}

/** One soft line for the UI, or null when the count looks fine. */
export function landAdvice(c: LandCount | null): string | null {
  if (!c || c.verdict === 'ok') return null;
  const n = `${c.off} land${c.off === 1 ? '' : 's'}`;
  return c.verdict === 'many' ? `Probably ${n} too many for this curve` : `Probably ${n} short for this curve`;
}
