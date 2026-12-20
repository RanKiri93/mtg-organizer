import { describe, expect, it } from 'vitest';
import { cardmarketLink, cheaperPrint, isBasicLand, mergeWish, pricedCard, totals, unitPrice, wishText } from '../wishlist';
import type { Card, CheapestPrint } from '../scryfall';

describe('wish list', () => {
  it('leaves out basic lands, snow ones included', () => {
    expect(isBasicLand('Mountain')).toBe(true);
    expect(isBasicLand('Snow-Covered Island')).toBe(true);
    expect(isBasicLand('Wastes')).toBe(true);
    expect(isBasicLand('Sacred Foundry')).toBe(false);
    expect(isBasicLand('X', { typeLine: 'Basic Snow Land — Swamp' })).toBe(true);
    expect(isBasicLand('Dryad Arbor', { typeLine: 'Land Creature — Forest Dryad' })).toBe(false);
  });

  it('merges additions per deck and keeps the first price', () => {
    const a = mergeWish(undefined, 'bolt', 'd1', { name: 'Lightning Bolt', quantity: 2, priceEur: 1.5 }, 100);
    expect(a).toMatchObject({ quantity: 2, decks: [{ deckId: 'd1', quantity: 2 }], addedPriceEur: 1.5, addedAt: 100 });
    const b = mergeWish(a, 'bolt', 'd2', { name: 'Lightning Bolt', quantity: 4, priceEur: 2 }, 200);
    expect(b).toMatchObject({ quantity: 6, decks: [{ deckId: 'd1', quantity: 2 }, { deckId: 'd2', quantity: 4 }], addedPriceEur: 1.5, addedAt: 100, updatedAt: 200 });
    const c = mergeWish(b, 'bolt', 'd1', { name: 'Lightning Bolt', quantity: 1 }, 300);
    expect(c.decks[0]).toEqual({ deckId: 'd1', quantity: 3 });
    const byHand = mergeWish(c, 'bolt', null, { name: 'Lightning Bolt', quantity: 1 }, 400);
    expect(byHand.quantity).toBe(8);
    expect(byHand.decks).toHaveLength(2);
  });

  it('prices in dollars first, totals per currency', () => {
    expect(unitPrice({ priceEur: 1, priceUsd: 2 })).toEqual({ amount: 2, currency: '$' });
    expect(unitPrice({ priceEur: 1 })).toEqual({ amount: 1, currency: '€' });
    expect(unitPrice({ priceUsd: 2 })).toEqual({ amount: 2, currency: '$' });
    expect(unitPrice(undefined)).toBeNull();
    const cards = new Map<string, Card | undefined>([
      ['a', { priceEur: 2 } as Card],
      ['b', { priceUsd: 3 } as Card],
      ['c', undefined],
    ]);
    const items = [
      { key: 'a', name: 'A', quantity: 2, decks: [], addedAt: 0, updatedAt: 0 },
      { key: 'b', name: 'B', quantity: 1, decks: [], addedAt: 0, updatedAt: 0 },
      { key: 'c', name: 'C', quantity: 1, decks: [], addedAt: 0, updatedAt: 0 },
    ];
    expect(totals(items, cards)).toEqual([{ currency: '€', amount: 4 }, { currency: '$', amount: 3 }]);
  });

  it('exports one "N Name" per line and links to Cardmarket', () => {
    expect(wishText([{ name: 'Lightning Bolt', quantity: 4 }, { name: 'Gone', quantity: 0 }, { name: 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', quantity: 1 }])).toBe('4 Lightning Bolt\n1 Fable of the Mirror-Breaker // Reflection of Kiki-Jiki');
    expect(cardmarketLink('Lightning Bolt', { cardmarketUrl: 'https://cm/x' })).toBe('https://cm/x');
    expect(cardmarketLink('Lightning Bolt')).toBe('https://www.cardmarket.com/en/Magic/Products/Search?searchString=Lightning%20Bolt');
  });
});

describe('cheapest printing', () => {
  const card = (c: Partial<Card>) => ({ id: 'default', ...c }) as Card;
  const print = (p: Partial<CheapestPrint>): CheapestPrint => ({ oracleId: 'o', id: 'other', set: 'Theros', priceUsd: 7.24, fetchedAt: 0, ...p });

  it('is offered only when another printing really saves something', () => {
    expect(cheaperPrint(card({ priceUsd: 8.66 }), print({}))).toMatchObject({ set: 'Theros', priceUsd: 7.24 });
    expect(cheaperPrint(card({ priceUsd: 0.3 }), print({ priceUsd: 0.25 }))).toBeDefined();
    expect(cheaperPrint(card({ priceUsd: 0.3 }), print({ priceUsd: 0.27 }))).toBeUndefined();
    expect(cheaperPrint(card({ priceUsd: 7 }), print({}))).toBeUndefined();
    // The same printing, priced on another day.
    expect(cheaperPrint(card({ priceUsd: 8.66 }), print({ id: 'default' }))).toBeUndefined();
    // Euros and dollars can't be compared.
    expect(cheaperPrint(card({ priceEur: 9 }), print({}))).toBeUndefined();
    expect(cheaperPrint(card({ priceUsd: 8.66 }), print({ id: undefined, set: undefined, priceUsd: undefined }))).toBeUndefined();
  });

  it('stands in for a default printing without any price', () => {
    const priced = pricedCard(card({}), print({ cardmarketUrl: 'u' }));
    expect(priced).toMatchObject({ id: 'other', priceUsd: 7.24, cardmarketUrl: 'u' });
    expect(cheaperPrint(priced, print({}))).toBeUndefined();
    expect(pricedCard(card({ priceEur: 9 }), print({}))).toEqual(card({ priceEur: 9 }));
    expect(pricedCard(undefined, print({}))).toBeUndefined();
  });
});
