import { describe, expect, it } from 'vitest';
import { formatDeck, parseDeck } from '../parseDeck';

describe('parseDeck', () => {
  it('reads an Arena export with Deck/Sideboard headers and set codes', () => {
    const d = parseDeck('Deck\n4 Lightning Bolt (2X2) 117\n2 Fire // Ice (MH2) 290\n\nSideboard\n2 Blood Moon (M10) 132');
    expect(d.main).toEqual([
      { name: 'Lightning Bolt', quantity: 4 },
      { name: 'Fire // Ice', quantity: 2 },
    ]);
    expect(d.side).toEqual([{ name: 'Blood Moon', quantity: 2 }]);
  });

  it('treats the block after a blank line as the sideboard in MTGO exports', () => {
    const d = parseDeck('4 Counterspell\n4 Island\n\n3 Mystical Dispute');
    expect(d.main.map((e) => e.name)).toEqual(['Counterspell', 'Island']);
    expect(d.side).toEqual([{ name: 'Mystical Dispute', quantity: 3 }]);
  });

  it('does not split on blank lines between type sections', () => {
    const d = parseDeck('Creatures (4)\n4 Ragavan, Nimble Pilferer\n\nInstants (4)\n4 Consider\n\nSideboard (2)\n2 Fury');
    expect(d.main.map((e) => e.name)).toEqual(['Ragavan, Nimble Pilferer', 'Consider']);
    expect(d.side).toEqual([{ name: 'Fury', quantity: 2 }]);
  });

  it('supports SB: prefixes, "4x" quantities, duplicates and junk lines', () => {
    const d = parseDeck('4x Consider\n2 Consider\nSB: 1 Fury\nnot a card');
    expect(d.main).toEqual([{ name: 'Consider', quantity: 6 }]);
    expect(d.side).toEqual([{ name: 'Fury', quantity: 1 }]);
    expect(d.unparsed).toEqual(['not a card']);
  });

  it('round-trips through formatDeck', () => {
    const d = parseDeck(formatDeck([{ name: 'Island', quantity: 4 }], [{ name: 'Fury', quantity: 2 }]));
    expect(d.main).toEqual([{ name: 'Island', quantity: 4 }]);
    expect(d.side).toEqual([{ name: 'Fury', quantity: 2 }]);
  });
});
