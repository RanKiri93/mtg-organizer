// Numbers for decks being built from scratch.
import { cardKey } from './scryfall';
import type { ResolvedEntry } from './stats';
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
