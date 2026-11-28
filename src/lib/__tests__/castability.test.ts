import { describe, expect, it } from 'vitest';
import { canPay, castability } from '../castability';
import type { Card } from '../scryfall';

const card = (name: string, over: Partial<Card>): Card => ({
  key: name.toLowerCase(), id: '', oracleId: '', name, manaCost: '', cmc: 0, typeLine: 'Land', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});
const island = card('Island', { typeLine: 'Basic Land — Island', oracleText: '({T}: Add {U}.)' });
const mountain = card('Mountain', { typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)' });
const counterspell = card('Counterspell', { typeLine: 'Instant', manaCost: '{U}{U}', cmc: 2 });
const bolt = card('Lightning Bolt', { typeLine: 'Instant', manaCost: '{R}', cmc: 1 });
const filler = card('Filler', { typeLine: 'Sorcery', manaCost: '{3}', cmc: 3 });
const row = (r: ReturnType<typeof castability>, name: string) => r.find((x) => x.name === name)!;

describe('canPay', () => {
  it('matches colored pips to lands, including hybrid', () => {
    expect(canPay([['U'], ['R']], [['U'], ['U']], 0)).toBe(false);
    expect(canPay([['U', 'R'], ['U']], [['U'], ['U']], 0)).toBe(true);
    expect(canPay([['R'], ['W']], [['R', 'W'], ['R']], 0)).toBe(true);
    expect(canPay([['U'], ['U']], [['U']], 2)).toBe(false);
  });
});

describe('castability', () => {
  it('is certain with a mono-color mana base, given land drops', () => {
    const r = castability([{ name: 'Island', quantity: 20, card: island }, { name: 'Counterspell', quantity: 40, card: counterspell }], { iterations: 500 });
    expect(row(r, 'Counterspell').onCurve).toBe(1);
  });

  it('agrees roughly with the hypergeometric odds for a split mana base', () => {
    // 10 Islands, 10 Mountains: the exact P(two Islands by turn 2 | two lands) on the play is 48.5%.
    const r = castability(
      [
        { name: 'Island', quantity: 10, card: island },
        { name: 'Mountain', quantity: 10, card: mountain },
        { name: 'Counterspell', quantity: 4, card: counterspell },
        { name: 'Lightning Bolt', quantity: 4, card: bolt },
        { name: 'Filler', quantity: 32, card: filler },
      ],
      { iterations: 4000 },
    );
    expect(row(r, 'Counterspell').onCurve).toBeGreaterThan(0.44);
    expect(row(r, 'Counterspell').onCurve).toBeLessThan(0.53);
    expect(row(r, 'Lightning Bolt').onCurve).toBeGreaterThan(0.45);
    // Worst first.
    expect(r[r.length - 1].onCurve).toBeGreaterThanOrEqual(r[0].onCurve);
  });

  it('uses fetches for the missing color and respects lands that enter tapped', () => {
    const tarn = card('Scalding Tarn', { oracleText: '{T}, Pay 1 life, Sacrifice this land: Search your library for an Island or Mountain card, put it onto the battlefield, then shuffle.' });
    const tapland = card('Tapland', { oracleText: 'This land enters tapped.\n{T}: Add {R}.' });
    const withFetch = castability([{ name: 'Scalding Tarn', quantity: 10, card: tarn }, { name: 'Island', quantity: 4, card: island }, { name: 'Mountain', quantity: 6, card: mountain }, { name: 'Lightning Bolt', quantity: 40, card: bolt }], { iterations: 1000 });
    // Misses are hands whose only lands are Islands.
    expect(row(withFetch, 'Lightning Bolt').onCurve).toBeGreaterThan(0.9);
    const tapped = castability([{ name: 'Tapland', quantity: 20, card: tapland }, { name: 'Lightning Bolt', quantity: 40, card: bolt }], { iterations: 500 });
    expect(row(tapped, 'Lightning Bolt').onCurve).toBe(0);
  });
});
