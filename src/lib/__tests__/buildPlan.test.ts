import { describe, expect, it } from 'vitest';
import { deckCost, fillSlots, guessSlot } from '../buildPlan';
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

const card = (typeLine: string, oracleText = ''): Card => ({ typeLine, oracleText }) as Card;

describe('guessSlot', () => {
  it.each([
    ['Basic Land — Mountain', '', 'lands'],
    ['Creature — Human Monk', 'Haste\nProwess', 'threats'],
    ['Instant', 'Lightning Bolt deals 3 damage to any target.', 'interaction'],
    ['Instant', 'Counter target spell.', 'interaction'],
    ['Sorcery', 'Target opponent reveals their hand. You choose a nonland card from it. That player discards that card.', 'interaction'],
    ['Instant', 'Scry 1.\nDraw a card.', 'cardFlow'],
    ['Sorcery', 'Look at the top two cards of your library. Exile one of them face down and put the other on the bottom of your library.', 'cardFlow'],
    ['Enchantment', 'Creatures you control get +1/+0.', 'other'],
  ] as const)('%s: %s → %s', (type, text, slot) => {
    expect(guessSlot(card(type, text))).toBe(slot);
  });
});

describe('fillSlots', () => {
  it('counts copies per slot, honours moved cards and custom targets', () => {
    const main = [
      entry('Mountain', 20, card('Basic Land — Mountain')),
      entry('Lightning Bolt', 4, card('Instant', 'Lightning Bolt deals 3 damage to any target.')),
      entry('Opt', 4, card('Instant', 'Scry 1.\nDraw a card.')),
      entry('Gone', 0, card('Instant')),
    ];
    const fills = fillSlots(main, { lands: 22 }, { Opt: 'other' });
    const by = Object.fromEntries(fills.map((f) => [f.key, f]));
    expect(by.lands).toMatchObject({ count: 20, target: 22 });
    expect(by.interaction).toMatchObject({ count: 4, target: 10 });
    expect(by.other.entries.map((e) => e.name)).toEqual(['Opt']);
    expect(by.cardFlow.count).toBe(0);
    expect(fills.map((f) => f.key)).toEqual(['threats', 'interaction', 'cardFlow', 'other', 'lands']);
  });
});
