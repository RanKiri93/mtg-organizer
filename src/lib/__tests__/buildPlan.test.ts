import { describe, expect, it } from 'vitest';
import { deckCost } from '../buildPlan';
import type { Card } from '../scryfall';
import type { ResolvedEntry } from '../stats';

const entry = (name: string, quantity: number, card?: Partial<Card>): ResolvedEntry => ({ name, quantity, card: card as Card | undefined });

describe('deckCost', () => {
  const entries = [
    entry('Lightning Bolt', 4, { priceUsd: 1.5, typeLine: 'Instant' }),
    entry('Mountain', 20, { priceUsd: 0.3, typeLine: 'Basic Land — Mountain' }),
    entry('Ragavan, Nimble Pilferer', 1, { typeLine: 'Legendary Creature' }),
    entry('Lightning Bolt', 2, { priceUsd: 1.5, typeLine: 'Instant' }),
  ];
  const owned = new Map([['lightning bolt', 4]]);

  it('skips basics, adds copies across boards and counts unpriced cards', () => {
    expect(deckCost(entries, owned, false)).toEqual({ cost: 9, unpriced: 1 });
  });

  it('leaves out owned copies when they are free', () => {
    expect(deckCost(entries, owned, true)).toEqual({ cost: 3, unpriced: 1 });
  });
});
