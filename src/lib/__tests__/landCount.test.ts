import { describe, expect, it } from 'vitest';
import { accelWeight, landAdvice, landCount, mdfcLandBack } from '../landCount';
import { floodRisk, keyNumbers, type ResolvedEntry } from '../stats';
import type { Card } from '../scryfall';

const card = (over: Partial<Card>): Card => ({
  key: '', id: '', oracleId: '', name: '', manaCost: '', cmc: 0, typeLine: '', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});

const bear = card({ name: 'Bear', cmc: 2, manaCost: '{1}{G}', typeLine: 'Creature — Bear', oracleText: '' });
const giant = card({ name: 'Giant', cmc: 4, manaCost: '{3}{G}', typeLine: 'Creature — Giant', oracleText: '' });
const forest = card({ name: 'Forest', typeLine: 'Basic Land — Forest' });
const elves = card({ name: 'Llanowar Elves', cmc: 1, manaCost: '{G}', typeLine: 'Creature — Elf Druid', oracleText: '{T}: Add {G}.' });
const consider = card({ name: 'Consider', cmc: 1, manaCost: '{U}', typeLine: 'Instant', oracleText: 'Surveil 1. Draw a card.' });
const solRing = card({ name: 'Sol Ring', cmc: 1, manaCost: '{1}', typeLine: 'Artifact', oracleText: '{T}: Add {C}{C}.' });
const growth = card({ name: 'Rampant Growth', cmc: 2, manaCost: '{1}{G}', typeLine: 'Sorcery', oracleText: 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.' });
const tymna = card({ name: 'Tymna', cmc: 3, manaCost: '{1}{W}{B}', typeLine: 'Legendary Creature', oracleText: 'Whenever … you may pay 1 life and draw a card.' });
const call = card({
  name: "Emeria's Call // Emeria, Shattered Skyclave", cmc: 7, manaCost: '{4}{W}{W}{W}', typeLine: 'Sorcery // Land',
  oracleText: 'Create two 4/4 white Angel Warrior creature tokens with flying. // As Emeria, Shattered Skyclave enters, you may pay 3 life. If you don\'t, it enters tapped.\n{T}: Add {W}.',
});
const agadeem = card({ ...call, name: 'Tapped MDFC', oracleText: 'Return a creature card. // This land enters tapped.\n{T}: Add {B}.' });
const landfaller = card({ name: 'Landfaller', cmc: 2, manaCost: '{1}{G}', typeLine: 'Creature', oracleText: 'Landfall — Whenever a land you control enters, put a +1/+1 counter on this creature.' });

/** A 60-card deck: `lands` Forests and the rest split between bears and giants (avg MV 3 when equal). */
const deck = (lands: number, extra: ResolvedEntry[] = [], spells = 60 - lands - extra.reduce((n, e) => n + e.quantity, 0)): ResolvedEntry[] => [
  { name: 'Forest', quantity: lands, card: forest },
  { name: 'Bear', quantity: Math.ceil(spells / 2), card: bear },
  { name: 'Giant', quantity: Math.floor(spells / 2), card: giant },
  ...extra,
];

describe('cheap ramp and draw', () => {
  it('counts mana creatures, cantrips and land search as 0.28', () => {
    expect(accelWeight(elves)).toBeCloseTo(0.28);
    expect(accelWeight(consider)).toBeCloseTo(0.28);
    expect(accelWeight(growth)).toBeCloseTo(0.28);
  });
  it('counts Sol Ring-style fast mana as a whole land', () => {
    expect(accelWeight(solRing)).toBe(1);
  });
  it('ignores expensive spells, lands, and creatures that only draw on a trigger', () => {
    expect(accelWeight(giant)).toBe(0);
    expect(accelWeight(forest)).toBe(0);
    expect(accelWeight(tymna)).toBe(0);
    expect(accelWeight(card({ ...tymna, cmc: 2 }))).toBe(0);
  });
});

describe('MDFC land backs', () => {
  it('reads untapped (pay 3 life) and tapped backs', () => {
    expect(mdfcLandBack(call)).toBe('untapped');
    expect(mdfcLandBack(agadeem)).toBe('tapped');
    expect(mdfcLandBack(bear)).toBeNull();
    expect(mdfcLandBack(forest)).toBeNull();
  });
});

describe('landCount', () => {
  it('follows the 60-card formula: 19.59 + 1.90 × avg MV', () => {
    const c = landCount(deck(24))!;
    expect(c.target).toBeCloseTo(19.59 + 1.9 * 3, 5);
    expect(c.verdict).toBe('ok');
    expect(landAdvice(c)).toBeNull();
  });

  it('flags a land-heavy deck', () => {
    const c = landCount(deck(29))!;
    expect(c.verdict).toBe('many');
    expect(c.off).toBe(4);
    expect(landAdvice(c)).toBe('Probably 4 lands too many for this curve');
  });

  it('flags a land-light deck', () => {
    const c = landCount(deck(20))!;
    expect(c.verdict).toBe('few');
    expect(landAdvice(c)).toMatch(/short/);
  });

  it('stays quiet within the tolerance', () => {
    // Target 25.29; 1.5 either way is fine.
    expect(landCount(deck(26))!.verdict).toBe('ok');
    expect(landCount(deck(24))!.verdict).toBe('ok');
  });

  it('lowers the target for cheap ramp and draw', () => {
    const plain = landCount(deck(24))!;
    const ramp = landCount(deck(24, [{ name: 'Llanowar Elves', quantity: 4, card: elves }, { name: 'Consider', quantity: 4, card: consider }]))!;
    expect(ramp.accel).toBe(8);
    // Eight cheap spells lower the target by 8 × 0.28, but also lower the average MV.
    expect(ramp.target).toBeLessThan(plain.target - 8 * 0.28);
  });

  it('counts MDFCs as part of a land, so they can tip a deck into too many', () => {
    const base = deck(26);
    expect(landCount(base)!.verdict).toBe('ok');
    const withMdfcs = deck(26, [{ name: call.name, quantity: 4, card: call }]);
    const c = landCount(withMdfcs)!;
    expect(c.mdfcs).toBe(4);
    expect(c.effective).toBeCloseTo(26 + 4 * 0.74);
    expect(c.lands).toBe(26);
  });

  it('allows extra lands in landfall decks', () => {
    const lf: ResolvedEntry[] = [{ name: 'Landfaller', quantity: 4, card: landfaller }];
    expect(landCount(deck(28))!.verdict).toBe('many');
    const c = landCount(deck(28, lf))!;
    expect(c.verdict).toBe('ok');
    expect(c.allowance).toMatch(/Landfall/);
  });

  it('uses the Commander formula for 100-card decks', () => {
    const cmd: ResolvedEntry[] = [
      { name: 'Forest', quantity: 41, card: forest },
      { name: 'Bear', quantity: 30, card: bear },
      { name: 'Giant', quantity: 29, card: giant },
    ];
    const c = landCount(cmd, 'commander')!;
    expect(c.commander).toBe(true);
    const avg = (30 * 2 + 29 * 4) / 59;
    expect(c.target).toBeCloseTo(31.42 + 3.13 * avg, 5);
    expect(c.verdict).toBe('ok');
    cmd[0].quantity = 46;
    expect(landCount(cmd, 'commander')!.verdict).toBe('many');
    // Karsten's Commander line asks for more lands than many players run: 37 with no ramp reads as short.
    cmd[0].quantity = 37;
    expect(landCount(cmd, 'commander')!.verdict).toBe('few');
  });

  it('scales the 60-card line by 2/3 for 40-card decks', () => {
    const limited: ResolvedEntry[] = [
      { name: 'Forest', quantity: 17, card: forest },
      { name: 'Bear', quantity: 12, card: bear },
      { name: 'Giant', quantity: 11, card: giant },
    ];
    const c = landCount(limited)!;
    expect(c.limited).toBe(true);
    expect(c.verdict).toBe('ok');
    // A 61st card doesn't scale a constructed target by 61/60 (that would add 0.4); only its MV counts.
    const sixtyOne = landCount(deck(24, [{ name: 'Bear', quantity: 1, card: bear }], 36))!;
    expect(sixtyOne.limited).toBe(false);
    expect(Math.abs(sixtyOne.target - landCount(deck(24))!.target)).toBeLessThan(0.1);
  });

  it('says nothing about tiny or spell-less decks', () => {
    expect(landCount([{ name: 'Forest', quantity: 20, card: forest }])).toBeNull();
    expect(landCount(deck(10, [], 10))).toBeNull();
  });
});

describe('floodRisk', () => {
  it('is P(7+ lands in 12 cards) and grows with the land count', () => {
    const low = floodRisk(deck(20));
    const mid = floodRisk(deck(24));
    const high = floodRisk(deck(28));
    expect(low).toBeLessThan(mid);
    expect(mid).toBeLessThan(high);
    expect(mid).toBeGreaterThan(0.05);
    expect(mid).toBeLessThan(0.25);
    expect(keyNumbers(deck(24)).flood).toBeCloseTo(mid, 10);
  });
  it('is 0 for decks smaller than 12 cards', () => {
    expect(floodRisk([{ name: 'Forest', quantity: 10, card: forest }])).toBe(0);
  });
});
