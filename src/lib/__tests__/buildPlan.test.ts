import { describe, expect, it } from 'vitest';
import { cardsToBuy, deckCost, fillSlots, finishChecks, guessSlot } from '../buildPlan';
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

describe('finishing', () => {
  const bolt = { typeLine: 'Instant', oracleText: 'Lightning Bolt deals 3 damage to any target.', manaCost: '{R}', cmc: 1, colors: ['R'], colorIdentity: ['R'], priceUsd: 1.5, legalities: { modern: 'legal' } };
  const guide = { typeLine: 'Creature — Goblin Scout', oracleText: 'Haste', manaCost: '{R}', cmc: 1, colors: ['R'], colorIdentity: ['R'], priceUsd: 0.5, legalities: { modern: 'legal' } };
  const mountain = { name: 'Mountain', typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)', manaCost: '', cmc: 0, colors: [], colorIdentity: [], legalities: { modern: 'legal' } };
  const deck = [entry('Lightning Bolt', 4, bolt), entry('Goblin Guide', 36, guide), entry('Mountain', 20, mountain)];
  const brief = { concept: '', colors: ['R'], budgetTotal: 10, budgetPerCard: 1, ownedFree: true, targets: { threats: 36, interaction: 4, cardFlow: 0, other: 0, lands: 20 } };

  it('lists what to look at, passing and failing', () => {
    const checks = finishChecks(deck, [], 'modern', brief, new Map());
    const text = checks.map((c) => `${c.ok ? 'ok' : '!!'} ${c.text}`);
    expect(text).toContain('ok 60 cards in the main deck');
    expect(text).toContain('!! 36 copies of Goblin Guide across main and sideboard');
    expect(finishChecks(deck.slice(0, 1), [], 'modern', brief).map((c) => c.text)).toContain('Every card is legal in Modern');
    expect(text).toContain('ok Every slot reaches its target');
    expect(text.find((t) => t.includes('budget'))).toMatch(/^!! \$24\.00, \$14\.00 over the \$10\.00 budget/);
    expect(text).toContain('!! Over the $1.00 per-card limit: Lightning Bolt');
    expect(text.some((t) => /lands/.test(t))).toBe(true);
  });

  it('flags a short deck and slots below target', () => {
    const checks = finishChecks([entry('Lightning Bolt', 4, bolt)], [], 'modern', { ...brief, budgetTotal: undefined, budgetPerCard: undefined }, undefined);
    expect(checks[0]).toEqual({ ok: false, text: 'The main deck has 4 cards; it needs at least 60' });
    expect(checks.find((c) => c.text.startsWith('Slots below target'))?.text).toMatch(/Threats 0\/36/);
    expect(checks.find((c) => c.text.includes('land count'))).toEqual({ ok: false, text: 'Too few spells yet to check the land count' });
  });

  it('buys only what is not owned, not basic and not already wished for', () => {
    const lines = cardsToBuy([...deck, entry('Lightning Bolt', 2, bolt)], new Map([['lightning bolt', 1]]), new Map([['goblin guide', 30]]));
    expect(lines.map(({ name, quantity, priceUsd }) => ({ name, quantity, priceUsd }))).toEqual([
      { name: 'Goblin Guide', quantity: 6, priceUsd: 0.5 },
      { name: 'Lightning Bolt', quantity: 5, priceUsd: 1.5 },
    ]);
  });
});
