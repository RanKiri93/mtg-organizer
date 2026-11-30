// Numbers for decks being built from scratch.
import { cardKey, type Card } from './scryfall';
import { isLand, type ResolvedEntry } from './stats';
import { isBasicLand } from './wishlist';

/** What the deck costs to buy: basics are free, and owned copies too when the brief says so. */
export function deckCost(entries: ResolvedEntry[], owned: Map<string, number> | undefined, ownedFree: boolean): { cost: number; unpriced: number } {
  const copies = new Map<string, { quantity: number; card: ResolvedEntry['card'] }>();
  for (const e of entries) {
    const hit = copies.get(e.name);
    copies.set(e.name, { quantity: (hit?.quantity ?? 0) + e.quantity, card: e.card ?? hit?.card });
  }
  let cost = 0;
  let unpriced = 0;
  for (const [name, { quantity, card }] of copies) {
    if (isBasicLand(name, card)) continue;
    const toBuy = ownedFree ? Math.max(0, quantity - (owned?.get(cardKey(name)) ?? 0)) : quantity;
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
