import { describe, expect, it } from 'vitest';
import { landColors, manaBase } from '../manaBase';
import type { Card } from '../scryfall';

const card = (name: string, over: Partial<Card>): Card => ({
  key: name, id: '', oracleId: '', name, manaCost: '', cmc: 0, typeLine: 'Land', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});

const vents = card('Steam Vents', { typeLine: 'Land — Island Mountain', oracleText: '({T}: Add {U} or {R}.)' });
const tarn = card('Scalding Tarn', { oracleText: '{T}, Pay 1 life, Sacrifice Scalding Tarn: Search your library for an Island or Mountain card, put it onto the battlefield, then shuffle.' });
const delta = card('Polluted Delta', { oracleText: 'Search your library for an Island or Swamp card, put it onto the battlefield.' });

describe('mana base', () => {
  it('reads shocks, fetches and basics, counting what each fetch can actually find', () => {
    const island = card('Island', { typeLine: 'Basic Land — Island', oracleText: '({T}: Add {U}.)' });
    const mire = card('Bloodstained Mire', { oracleText: 'Search your library for a Swamp or Mountain card, put it onto the battlefield, then shuffle.' });
    const withVents = [vents, island, tarn, delta, mire];
    expect([...landColors(vents, withVents)].sort()).toEqual(['R', 'U']);
    expect([...landColors(tarn, withVents)].sort()).toEqual(['R', 'U']);
    // Mire finds Steam Vents (a Mountain), so it makes blue as well.
    expect([...landColors(mire, withVents)].sort()).toEqual(['R', 'U']);
    // Without Steam Vents, Delta can only find the Island.
    expect([...landColors(delta, [island, delta])]).toEqual(['U']);
  });

  it('finds the most demanding cost per color, treating delve as cheap', () => {
    const entries = [
      { name: 'Steam Vents', quantity: 4, card: vents },
      { name: 'Island', quantity: 10, card: card('Island', { typeLine: 'Basic Land — Island', oracleText: '({T}: Add {U}.)' }) },
      { name: 'Counterspell', quantity: 4, card: card('Counterspell', { typeLine: 'Instant', manaCost: '{U}{U}', cmc: 2 }) },
      { name: 'Murktide Regent', quantity: 4, card: card('Murktide Regent', { typeLine: 'Creature', manaCost: '{5}{U}{U}', cmc: 7, oracleText: 'Delve' }) },
      { name: 'Lightning Bolt', quantity: 4, card: card('Lightning Bolt', { typeLine: 'Instant', manaCost: '{R}', cmc: 1 }) },
    ];
    expect(manaBase(entries)).toMatchObject([
      { color: 'U', sources: 14, need: 20, card: 'Counterspell', cost: '{U}{U}' },
      { color: 'R', sources: 4, need: 14, card: 'Lightning Bolt', cost: '{R}' },
    ]);
  });
});
