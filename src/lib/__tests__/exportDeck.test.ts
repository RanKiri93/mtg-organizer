import { describe, expect, it } from 'vitest';
import { exportDeck } from '../exportDeck';
import { parseDeck } from '../parseDeck';

const main = [{ name: 'Fire // Ice', quantity: 2 }, { name: 'Island', quantity: 3 }];
const side = [{ name: 'Fury', quantity: 2 }];

describe('exportDeck', () => {
  it('writes each client format', () => {
    expect(exportDeck(main, side, 'mtgo')).toBe('2 Fire/Ice\n3 Island\n\n2 Fury');
    expect(exportDeck(main, side, 'arena')).toBe('Deck\n2 Fire // Ice\n3 Island\n\nSideboard\n2 Fury');
    expect(exportDeck(main, side, 'moxfield')).toBe('2 Fire // Ice\n3 Island\n\nSIDEBOARD:\n2 Fury');
  });

  it('round-trips the Arena and Moxfield formats through our own parser', () => {
    for (const f of ['arena', 'moxfield'] as const) {
      const back = parseDeck(exportDeck(main, side, f));
      expect(back.main).toEqual(main);
      expect(back.side).toEqual(side);
    }
  });
});
