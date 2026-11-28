import { describe, expect, it } from 'vitest';
import { atLeast, cardsSeenByTurn, colorPips, hypergeom, manaCurve, shuffledLibrary, type ResolvedEntry } from '../stats';
import type { Card } from '../scryfall';

const card = (over: Partial<Card>): Card => ({
  key: '', id: '', oracleId: '', name: '', manaCost: '', cmc: 0, typeLine: '', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});

describe('probability', () => {
  it('matches known hypergeometric values for a 60-card deck', () => {
    expect(atLeast(60, 4, 7)).toBeCloseTo(0.3995, 4);
    expect(hypergeom(60, 18, 7, 2)).toBeCloseTo(0.337, 3);
  });

  it('counts cards seen by turn on the play and draw', () => {
    expect(cardsSeenByTurn(1, true)).toBe(7);
    expect(cardsSeenByTurn(4, true)).toBe(10);
    expect(cardsSeenByTurn(4, false)).toBe(11);
  });
});

describe('deck stats', () => {
  const entries: ResolvedEntry[] = [
    { name: 'Bolt', quantity: 4, card: card({ cmc: 1, manaCost: '{R}', typeLine: 'Instant' }) },
    { name: 'Fire // Ice', quantity: 2, card: card({ cmc: 4, manaCost: '{1}{R} // {1}{U}', typeLine: 'Instant // Instant' }) },
    { name: 'Murktide', quantity: 4, card: card({ cmc: 7, manaCost: '{5}{U}{U}', typeLine: 'Creature — Dragon' }) },
    { name: 'Island', quantity: 10, card: card({ typeLine: 'Basic Land — Island' }) },
  ];

  it('builds a non-land curve with a 7+ bucket', () => {
    const curve = manaCurve(entries);
    expect(curve.find((b) => b.label === '1')?.count).toBe(4);
    expect(curve.find((b) => b.label === '0')?.count).toBe(0);
    expect(curve.at(-1)).toEqual({ label: '7+', count: 4 });
  });

  it('counts colored pips', () => {
    expect(colorPips(entries)).toMatchObject({ R: 6, U: 10 });
  });

  it('expands quantities when shuffling', () => {
    expect(shuffledLibrary(entries)).toHaveLength(20);
  });
});
