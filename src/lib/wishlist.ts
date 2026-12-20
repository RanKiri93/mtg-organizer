// The wish list's rules, apart from storage: which new deck cards count as
// things to buy, how additions merge into existing entries, what an entry
// costs, and the text you paste into Cardmarket or another shop.
import type { WishItem } from '../data/db';
import { sameCardKey, type Card, type CheapestPrint } from './scryfall';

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

/** Takes back copies `mergeWish` added for a deck. The quantity can reach 0, which means the entry should go. */
export function unmergeWish(item: WishItem, deckId: string, quantity: number, now: number): WishItem {
  return {
    ...item,
    quantity: Math.max(0, item.quantity - quantity),
    decks: item.decks.map((d) => (d.deckId === deckId ? { ...d, quantity: d.quantity - quantity } : d)).filter((d) => d.quantity > 0),
    updatedAt: now,
  };
}

/**
 * Copies on the wish list a deck can count on, by sameCardKey: the ones added
 * for it and the ones added by hand, but not those another deck asked for.
 */
export function wishedFor(items: Pick<WishItem, 'name' | 'quantity' | 'decks'>[], deckId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const it of items) {
    const others = it.decks.reduce((n, d) => n + (d.deckId === deckId ? 0 : d.quantity), 0);
    const key = sameCardKey(it.name);
    // The quantity can be lowered by hand, so it caps what the decks asked for.
    out.set(key, (out.get(key) ?? 0) + Math.max(0, it.quantity - others));
  }
  return out;
}

/** Today's price for one copy: dollars (TCGplayer, as Scryfall reports it) when known, else euros (Cardmarket). */
export function unitPrice(card: Pick<Card, 'priceEur' | 'priceUsd'> | undefined): { amount: number; currency: '€' | '$' } | null {
  if (card?.priceUsd !== undefined) return { amount: card.priceUsd, currency: '$' };
  if (card?.priceEur !== undefined) return { amount: card.priceEur, currency: '€' };
  return null;
}

/** A saving smaller than this per copy isn't worth hunting down another printing for. */
const WORTH_SAVING = 0.05;

/** The cheapest printing, if buying it instead of the one priced by default saves something. */
export function cheaperPrint(card: Pick<Card, 'id' | 'priceUsd'> | undefined, print: CheapestPrint | undefined): (CheapestPrint & { set: string; priceUsd: number }) | undefined {
  if (card?.priceUsd === undefined || print?.priceUsd === undefined || !print.set || print.id === card.id) return undefined;
  // Rounded, because 0.30 - 0.25 is a hair under 0.05.
  const saving = Math.round((card.priceUsd - print.priceUsd) * 100) / 100;
  return saving >= WORTH_SAVING ? { ...print, set: print.set, priceUsd: print.priceUsd } : undefined;
}

/** The default printing sometimes has no price at all (online-only or brand new): then the cheapest one stands in for it. */
export function pricedCard(card: Card | undefined, print: CheapestPrint | undefined): Card | undefined {
  if (!card || unitPrice(card) || print?.priceUsd === undefined) return card;
  return { ...card, id: print.id ?? card.id, priceUsd: print.priceUsd, cardmarketUrl: print.cardmarketUrl ?? card.cardmarketUrl };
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
