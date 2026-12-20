import { describe, expect, it } from 'vitest';
import { ANY_LAND, comboOdds, copiesOf, loadOdds, storeOdds, type OddsGroup } from '../odds';
import type { Card } from '../scryfall';
import { atLeast, type ResolvedEntry } from '../stats';

const entry = (name: string, quantity: number, typeLine = 'Instant'): ResolvedEntry => ({
  name,
  quantity,
  card: { key: name.toLowerCase(), id: '', oracleId: '', name, manaCost: '', cmc: 0, typeLine, oracleText: '', colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0 } as Card,
});
const deck = [entry('A', 4), entry('B', 4), entry('C', 3), entry('Filler', 27), entry('Island', 18, 'Basic Land — Island'), entry('Tower', 4, 'Land')];
const g = (need: number, ...cards: string[]): OddsGroup => ({ need, cards });

/** Every possible hand, one by one: slow, but plainly right. `wins` says whether a hand does it. */
function byHand(entries: ResolvedEntry[], size: number, wins: (hand: string[]) => boolean) {
  const all = entries.flatMap((e) => Array<string>(e.quantity).fill(e.name));
  let hits = 0;
  let hands = 0;
  const pick = (at: number, hand: string[]) => {
    if (hand.length === size) {
      hands++;
      if (wins(hand)) hits++;
      return;
    }
    for (let i = at; i < all.length; i++) pick(i + 1, [...hand, all[i]]);
  };
  pick(0, []);
  return hits / hands;
}

describe('comboOdds', () => {
  it('matches the plain odds for one card, several cards and all lands', () => {
    expect(comboOdds(deck, [g(1, 'A')], 7)).toBeCloseTo(atLeast(60, 4, 7), 10);
    expect(comboOdds(deck, [g(1, 'A', 'B', 'C')], 9)).toBeCloseTo(atLeast(60, 11, 9), 10);
    expect(comboOdds(deck, [g(3, ANY_LAND)], 9)).toBeCloseTo(atLeast(60, 22, 9, 3), 10);
  });

  it('gives both halves of a combo their joint odds', () => {
    // 1 − P(no A) − P(no B) + P(neither)
    const exact = 1 - 2 * (1 - atLeast(60, 4, 10)) + (1 - atLeast(60, 8, 10));
    expect(comboOdds(deck, [g(1, 'A'), g(1, 'B')], 10)).toBeCloseTo(exact, 10);
  });

  it('agrees with counting every hand, also when a card fits two groups', () => {
    const small = [entry('A', 2), entry('B', 2), entry('Both', 2), entry('Filler', 4), entry('Island', 3, 'Basic Land — Island')];
    const n = (hand: string[], name: string) => hand.filter((c) => c === name).length;
    // One "Both" can't be A and B at once.
    const wins = (h: string[]) => n(h, 'A') + n(h, 'Both') >= 1 && n(h, 'B') + n(h, 'Both') >= 1 && n(h, 'A') + n(h, 'B') + n(h, 'Both') >= 2;
    expect(comboOdds(small, [g(1, 'A', 'Both'), g(1, 'B', 'Both')], 5)).toBeCloseTo(byHand(small, 5, wins), 10);
    expect(comboOdds(small, [g(1, 'A', 'Both'), g(1, 'B', 'Both'), g(2, ANY_LAND)], 5)).toBeCloseTo(byHand(small, 5, (h) => wins(h) && n(h, 'Island') >= 2), 10);
  });

  it('needs two copies when the same card is asked for twice', () => {
    expect(comboOdds(deck, [g(1, 'A'), g(1, 'A')], 7)).toBeCloseTo(atLeast(60, 4, 7, 2), 10);
  });

  it('is impossible without enough copies, and certain once the whole deck is drawn', () => {
    expect(comboOdds(deck, [g(1, 'Not here')], 7)).toBe(0);
    expect(comboOdds(deck, [g(4, 'C')], 60)).toBe(0);
    expect(comboOdds(deck, [g(1, 'A'), g(3, 'C')], 80)).toBeCloseTo(1, 10);
  });

  it('finds a two-part card by either spelling', () => {
    const list = [entry('Fire // Ice', 4), entry('Filler', 56)];
    expect(copiesOf(list, 'Fire')).toBe(4);
    expect(comboOdds(list, [g(1, 'Fire')], 7)).toBeCloseTo(atLeast(60, 4, 7), 10);
    expect(copiesOf(deck, ANY_LAND)).toBe(22);
  });
});

describe('remembered odds', () => {
  const store = (initial?: string) => {
    let value = initial ?? null;
    return { getItem: () => value, setItem: (_: string, v: string) => void (value = v) };
  };

  it('comes back as it was left', () => {
    const s = store();
    storeOdds('d', [g(1, 'A', 'B'), g(3, ANY_LAND)], s);
    expect(loadOdds('d', s)).toEqual([g(1, 'A', 'B'), g(3, ANY_LAND)]);
  });

  it('ignores anything unreadable', () => {
    for (const bad of ['{', '[]', '{"cards":[]}', '[{"cards":"A","need":1}]', '[{"cards":["A"],"need":0}]', '[null]']) expect(loadOdds('d', store(bad))).toBeUndefined();
  });
});
