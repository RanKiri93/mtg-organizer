import { describe, expect, it } from 'vitest';
import { suggest } from '../manaSuggest';
import type { Card } from '../scryfall';

const card = (name: string, over: Partial<Card>): Card => ({
  key: name.toLowerCase(), id: name, oracleId: '', name, manaCost: '', cmc: 0, typeLine: 'Land', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});
const island = card('Island', { typeLine: 'Basic Land — Island', oracleText: '({T}: Add {U}.)' });
const mountain = card('Mountain', { typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)' });
const vents = card('Steam Vents', { typeLine: 'Land — Island Mountain', oracleText: "({T}: Add {U} or {R}.)\nAs this land enters, you may pay 2 life. If you don't, it enters tapped.", priceUsd: 12 });
const counterspell = card('Counterspell', { typeLine: 'Instant', manaCost: '{U}{U}', cmc: 2 });
const bolt = card('Lightning Bolt', { typeLine: 'Instant', manaCost: '{R}', cmc: 1 });
const filler = card('Filler', { typeLine: 'Sorcery', manaCost: '{3}', cmc: 3 });

// Too few Islands for a pile of Counterspells.
const deck = [
  { name: 'Island', quantity: 7, card: island },
  { name: 'Mountain', quantity: 13, card: mountain },
  { name: 'Counterspell', quantity: 12, card: counterspell },
  { name: 'Lightning Bolt', quantity: 4, card: bolt },
  { name: 'Filler', quantity: 24, card: filler },
];
const base = { maxPrice: null, budget: null, maxSwaps: 2, owned: {}, ownedOnly: false };

describe('mana base suggestions', () => {
  it('swaps Mountains for blue sources and improves castability', () => {
    const packages = suggest({ entries: deck, candidates: [vents], basics: [island, mountain], options: base });
    const best = packages.find((p) => p.id === 'best')!;
    expect(best.scoreAfter).toBeGreaterThan(best.scoreBefore + 0.03);
    expect(best.swaps.every((s) => s.out === 'Mountain' && ['Island', 'Steam Vents'].includes(s.in))).toBe(true);
  });

  it('respects the price limit, but counts owned copies as free', () => {
    const cheap = suggest({ entries: deck, candidates: [vents], basics: [island], options: { ...base, maxPrice: 1 } });
    expect(cheap.flatMap((p) => p.swaps).some((s) => s.in === 'Steam Vents')).toBe(false);
    const owned = suggest({ entries: deck, candidates: [vents], basics: [], options: { ...base, maxPrice: 1, owned: { 'steam vents': 2 } } });
    const swaps = owned.flatMap((p) => p.swaps).filter((s) => s.in === 'Steam Vents');
    expect(swaps.length).toBeGreaterThan(0);
    expect(swaps.every((s) => s.price === 0)).toBe(true);
  });

  it('with no swap limit, keeps going past a small cap until swaps stop helping', () => {
    const capped = suggest({ entries: deck, candidates: [], basics: [island, mountain], options: { ...base, maxSwaps: 1 } });
    const open = suggest({ entries: deck, candidates: [], basics: [island, mountain], options: { ...base, maxSwaps: null } });
    const best = open.find((p) => p.id === 'best')!;
    expect(best.swaps.length).toBeGreaterThan(1);
    expect(best.swaps.length).toBeLessThanOrEqual(20);
    expect(best.scoreAfter).toBeGreaterThan(capped.find((p) => p.id === 'best')!.scoreAfter);
  });
});
