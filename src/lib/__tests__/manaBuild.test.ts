import { describe, expect, it } from 'vitest';
import { buildManaBase } from '../manaBuild';
import type { Card } from '../scryfall';

const card = (name: string, over: Partial<Card>): Card => ({
  key: name.toLowerCase(), id: name, oracleId: '', name, manaCost: '', cmc: 0, typeLine: 'Land', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});
const island = card('Island', { typeLine: 'Basic Land — Island', oracleText: '({T}: Add {U}.)' });
const mountain = card('Mountain', { typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)' });
const vents = card('Steam Vents', { typeLine: 'Land — Island Mountain', oracleText: "({T}: Add {U} or {R}.)\nAs this land enters, you may pay 2 life. If you don't, it enters tapped." });
const tapland = card('Swiftwater Cliffs', { oracleText: 'This land enters tapped.\nWhen this land enters, you gain 1 life.\n{T}: Add {U} or {R}.' });
const counterspell = card('Counterspell', { typeLine: 'Instant', manaCost: '{U}{U}', cmc: 2 });
const bolt = card('Lightning Bolt', { typeLine: 'Instant', manaCost: '{R}', cmc: 1 });
const filler = card('Filler', { typeLine: 'Sorcery', manaCost: '{3}', cmc: 3 });
const total = (r: { lands: { quantity: number }[] }) => r.lands.reduce((n, l) => n + l.quantity, 0);
const qty = (r: { lands: { name: string; quantity: number }[] }, name: string) => r.lands.find((l) => l.name === name)?.quantity ?? 0;

describe('build mana base', () => {
  it('keeps good nonbasics, hits the land count, and leans basics toward the heavier color', () => {
    const entries = [
      { name: 'Counterspell', quantity: 12, card: counterspell },
      { name: 'Lightning Bolt', quantity: 4, card: bolt },
      { name: 'Filler', quantity: 24, card: filler },
      { name: 'Mountain', quantity: 20, card: mountain },
    ];
    const r = buildManaBase({ entries, pool: [{ card: vents, max: 4 }], basics: [island, mountain], landCount: 20 })!;
    expect(total(r)).toBe(20);
    expect(qty(r, 'Steam Vents')).toBe(4);
    expect(qty(r, 'Island')).toBeGreaterThan(qty(r, 'Mountain'));
    expect(r.scoreAfter).toBeGreaterThan(r.scoreBefore);
    // The lines show what changes against the current deck.
    expect(r.lands.find((l) => l.name === 'Mountain')?.current).toBe(20);
  });

  it('drops tapped lands that ruin turn-one plays, but not all nonbasics', () => {
    const entries = [
      { name: 'Lightning Bolt', quantity: 24, card: bolt },
      { name: 'Filler', quantity: 16, card: filler },
    ];
    const r = buildManaBase({ entries, pool: [{ card: tapland, max: 4 }, { card: vents, max: 4 }], basics: [mountain, island], landCount: 20 })!;
    expect(total(r)).toBe(20);
    expect(qty(r, 'Swiftwater Cliffs')).toBeLessThan(4);
    expect(r.dropped.some((d) => d.name === 'Swiftwater Cliffs')).toBe(true);
    expect(qty(r, 'Steam Vents')).toBe(4);
  });
});
