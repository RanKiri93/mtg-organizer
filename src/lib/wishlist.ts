// The wish list's rules, apart from storage: which new deck cards count as
// things to buy, how additions merge into existing entries, what an entry
// costs, and the text you paste into Cardmarket or another shop.
import type { WishItem } from '../data/db';
import type { Card } from './scryfall';

/** Basic lands (snow ones too) are never worth a wish-list entry. */
export function isBasicLand(name: string, card?: Pick<Card, 'typeLine'>): boolean {
  if (card) return /\bBasic\b/.test(card.typeLine) && /\bLand\b/.test(card.typeLine);
  return /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/i.test(name.trim());
}

export interface WishLine {
  name: string;
  quantity: number;
  priceEur?: number;
  priceUsd?: number;
}

/** Adds `line` for `deckId` (null: added by hand) to an entry, or starts one. Repeat adds for the same deck accumulate. */
export function mergeWish(existing: WishItem | undefined, key: string, deckId: string | null, line: WishLine, now: number): WishItem {
  const decks = [...(existing?.decks ?? [])];
  const i = decks.findIndex((d) => d.deckId === deckId);
  if (deckId === null) {
    /* not tied to a deck */
  } else if (i >= 0) decks[i] = { deckId, quantity: decks[i].quantity + line.quantity };
  else decks.push({ deckId, quantity: line.quantity });
  return {
    key,
    name: existing?.name ?? line.name,
    // Added on top of whatever was wanted before, including copies added by hand.
    quantity: (existing?.quantity ?? 0) + line.quantity,
    decks,
    addedPriceEur: existing ? existing.addedPriceEur : line.priceEur,
    addedPriceUsd: existing ? existing.addedPriceUsd : line.priceUsd,
    addedAt: existing?.addedAt ?? now,
    updatedAt: now,
  };
}

/** Today's price for one copy: dollars (TCGplayer, as Scryfall reports it) when known, else euros (Cardmarket). */
export function unitPrice(card: Pick<Card, 'priceEur' | 'priceUsd'> | undefined): { amount: number; currency: '€' | '$' } | null {
  if (card?.priceUsd !== undefined) return { amount: card.priceUsd, currency: '$' };
  if (card?.priceEur !== undefined) return { amount: card.priceEur, currency: '€' };
  return null;
}

export const money = (p: { amount: number; currency: string }) => `${p.currency}${p.amount.toFixed(2)}`;

/** Totals per currency, so euros and dollars are never added together. */
export function totals(items: Pick<WishItem, 'key' | 'quantity'>[], cards: Map<string, Card | undefined>): { currency: '€' | '$'; amount: number }[] {
  const sum = new Map<'€' | '$', number>();
  for (const it of items) {
    const p = unitPrice(cards.get(it.key));
    if (p) sum.set(p.currency, (sum.get(p.currency) ?? 0) + p.amount * it.quantity);
  }
  return [...sum].map(([currency, amount]) => ({ currency, amount }));
}

/** "4 Lightning Bolt" per line: Cardmarket's wants-list import and most shops' bulk search take this. */
export function wishText(items: Pick<WishItem, 'name' | 'quantity'>[]): string {
  return items
    .filter((i) => i.quantity > 0)
    .map((i) => `${i.quantity} ${i.name}`)
    .join('\n');
}

/** A Cardmarket link: the printing's page from Scryfall, or a name search. */
export function cardmarketLink(name: string, card?: Pick<Card, 'cardmarketUrl'>): string {
  return card?.cardmarketUrl ?? `https://www.cardmarket.com/en/Magic/Products/Search?searchString=${encodeURIComponent(name)}`;
}
