// Numbers for decks being built from scratch.
import { sameCardKey, type Card } from './scryfall';
import { isLand, type ResolvedEntry } from './stats';
import { isBasicLand, type WishLine } from './wishlist';
import { checkDeck, problems } from './legality';
import { landAdvice, landCount } from './landCount';
import { manaBase } from './manaBase';
import type { DeckBrief } from '../data/db';

/** What the deck costs to buy: basics are free, and owned copies too when the brief says so. */
export function deckCost(entries: ResolvedEntry[], owned: Map<string, number> | undefined, ownedFree: boolean): { cost: number; unpriced: number } {
  const copies = new Map<string, { name: string; quantity: number; card: ResolvedEntry['card'] }>();
  for (const e of entries) {
    const key = sameCardKey(e.name);
    const hit = copies.get(key);
    copies.set(key, { name: hit?.name ?? e.name, quantity: (hit?.quantity ?? 0) + e.quantity, card: e.card ?? hit?.card });
  }
  let cost = 0;
  let unpriced = 0;
  for (const [key, { name, quantity, card }] of copies) {
    if (isBasicLand(name, card)) continue;
    const toBuy = ownedFree ? Math.max(0, quantity - (owned?.get(key) ?? 0)) : quantity;
    if (!toBuy) continue;
    if (card?.priceUsd === undefined) unpriced += toBuy;
    else cost += card.priceUsd * toBuy;
  }
  return { cost, unpriced };
}

// --- Slots -------------------------------------------------------------------
// A deck being built is filled by role. Cards are sorted into slots by their
// type and Oracle text; the player can move a card to another slot.

export const SLOTS = ['threats', 'interaction', 'cardFlow', 'other', 'lands'] as const;
export type SlotKey = (typeof SLOTS)[number];

export const SLOT_NAMES: Record<SlotKey, string> = {
  threats: 'Threats',
  interaction: 'Interaction',
  cardFlow: 'Card flow',
  other: 'Other spells',
  lands: 'Lands',
};

/** A starting point for a 60-card deck; the player adjusts it. */
export const DEFAULT_TARGETS: Record<SlotKey, number> = { threats: 14, interaction: 10, cardFlow: 6, other: 6, lands: 24 };

const INTERACTION =
  /\b(counter target|destroy (target|all|each)|exile (target|all|each) (creature|artifact|enchantment|planeswalker|nonland|permanent|creatures|nonland permanents)|deals? (\d+|x|that much) damage to (any target|target creature|target player or planeswalker|target creature or planeswalker|each creature|each opponent)|target creature gets [-−]|creatures? (your opponents control )?gets? [-−]|fights? (target|up to)|return target (creature|nonland permanent|permanent) to its owner's hand|(target player|each opponent) sacrifices|target (player|opponent) (reveals their hand|discards))/i;
const CARD_FLOW = /\b(draws? (a|an additional|two|three|four|x|that many) cards?|scry \d|surveil \d|look at the top|investigate|connive|discover \d|explores?)\b/i;

/** The slot a card falls in by its type and text, before any choice by the player. */
export function guessSlot(card: Card | undefined): SlotKey {
  if (!card) return 'other';
  if (isLand(card)) return 'lands';
  if (/\b(Creature|Planeswalker|Battle)\b/.test(card.typeLine.split('//')[0])) return 'threats';
  if (INTERACTION.test(card.oracleText)) return 'interaction';
  if (CARD_FLOW.test(card.oracleText)) return 'cardFlow';
  return 'other';
}

export interface SlotFill {
  key: SlotKey;
  count: number;
  target: number;
  entries: ResolvedEntry[];
}

/** The main deck sorted into slots, with each slot's target. `placed` holds the player's choices by card name. */
export function fillSlots(main: ResolvedEntry[], targets: Partial<Record<SlotKey, number>> = {}, placed: Record<string, SlotKey> = {}): SlotFill[] {
  const fills = new Map<SlotKey, SlotFill>(SLOTS.map((key) => [key, { key, count: 0, target: targets[key] ?? DEFAULT_TARGETS[key], entries: [] }]));
  for (const e of main) {
    if (e.quantity <= 0) continue;
    const key = placed[e.name] && fills.has(placed[e.name]) ? placed[e.name] : guessSlot(e.card);
    const fill = fills.get(key)!;
    fill.count += e.quantity;
    fill.entries.push(e);
  }
  return [...fills.values()];
}

// --- Finishing ----------------------------------------------------------------

export interface FinishCheck {
  ok: boolean;
  text: string;
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const COLOR_WORDS: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

/** What to look at before calling a deck finished. Nothing here blocks it; the player decides. */
export function finishChecks(main: ResolvedEntry[], side: ResolvedEntry[], format: string, brief: DeckBrief, owned?: Map<string, number>): FinishCheck[] {
  const live = main.filter((e) => e.quantity > 0);
  const out: FinishCheck[] = [];

  const size = live.reduce((n, e) => n + e.quantity, 0);
  const sideSize = side.reduce((n, e) => n + Math.max(0, e.quantity), 0);
  out.push({ ok: size >= 60, text: size >= 60 ? `${size} cards in the main deck${sideSize ? `, ${sideSize} in the sideboard` : ''}` : `The main deck has ${size} cards; it needs at least 60` });
  const issues = problems(checkDeck(live, side.filter((e) => e.quantity > 0), format)).filter((c) => !/^Main deck has/.test(c.text));
  out.push(issues.length ? { ok: false, text: issues.map((c) => c.text).join('; ') } : { ok: true, text: format === 'other' ? 'Copy limits check out' : `Every card is legal in ${format[0].toUpperCase() + format.slice(1)}` });

  const lc = landCount(live, format);
  if (!lc) out.push({ ok: false, text: 'Too few spells yet to check the land count' });
  else {
    const advice = landAdvice(lc);
    out.push({ ok: !advice, text: advice ? `${lc.lands} lands. ${advice} (typical: ${lc.low}–${lc.high})` : `${lc.lands} lands, right for this curve` });
  }

  const short = manaBase(live).filter((r) => r.sources < r.need);
  if (live.some((e) => e.card && isLand(e.card)))
    out.push(
      short.length
        ? { ok: false, text: `Short of coloured sources: ${short.map((r) => `${COLOR_WORDS[r.color] ?? r.color} ${r.sources} of ${r.need}${r.card ? ` (for ${r.card})` : ''}`).join(', ')}` }
        : { ok: true, text: 'Enough coloured sources for every spell' },
    );

  const slots = fillSlots(live, brief.targets, brief.placed).filter((f) => f.count < f.target);
  out.push(slots.length ? { ok: false, text: `Slots below target: ${slots.map((f) => `${SLOT_NAMES[f.key]} ${f.count}/${f.target}`).join(', ')}` } : { ok: true, text: 'Every slot reaches its target' });

  if (brief.budgetTotal !== undefined) {
    const { cost } = deckCost([...live, ...side.filter((e) => e.quantity > 0)], owned, brief.ownedFree);
    out.push(cost <= brief.budgetTotal ? { ok: true, text: `${usd(cost)}, within the ${usd(brief.budgetTotal)} budget` } : { ok: false, text: `${usd(cost)}, ${usd(cost - brief.budgetTotal)} over the ${usd(brief.budgetTotal)} budget` });
  }
  if (brief.budgetPerCard !== undefined) {
    const limit = brief.budgetPerCard;
    const dear = [...new Set([...live, ...side].filter((e) => e.quantity > 0 && (e.card?.priceUsd ?? 0) > limit).map((e) => e.name))];
    out.push(dear.length ? { ok: false, text: `Over the ${usd(limit)} per-card limit: ${dear.join(', ')}` } : { ok: true, text: `No card over ${usd(limit)}` });
  }
  return out;
}

/**
 * The copies still to buy for the whole deck: not owned, not basic lands, and
 * not already on the wish list (`wished`, by sameCardKey; see wishedFor).
 */
export function cardsToBuy(entries: ResolvedEntry[], owned: Map<string, number> | undefined, wished: Map<string, number>): (WishLine & { card?: Card })[] {
  const copies = new Map<string, { name: string; quantity: number; card?: Card }>();
  for (const e of entries) {
    if (e.quantity <= 0) continue;
    const key = sameCardKey(e.name);
    const hit = copies.get(key);
    copies.set(key, { name: e.card?.name ?? e.name, quantity: (hit?.quantity ?? 0) + e.quantity, card: e.card ?? hit?.card });
  }
  const out: (WishLine & { card?: Card })[] = [];
  for (const [key, { name, quantity, card }] of copies) {
    if (isBasicLand(name, card)) continue;
    const n = quantity - (owned?.get(key) ?? 0) - (wished.get(key) ?? 0);
    if (n > 0) out.push({ name, quantity: n, priceUsd: card?.priceUsd, priceEur: card?.priceEur, card });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
