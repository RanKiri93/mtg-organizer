import { describe, expect, it } from 'vitest';
import { formatDeck, parseDeck, renameCard } from '../parseDeck';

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

  it('reads the deck name from an Arena export and keeps those lines out of the unreadable ones', () => {
    const d = parseDeck('About\nName Mono-Red Aggro\n\nDeck\n4 Monastery Swiftspear (KTK) 118\n\nSideboard\n2 Roiling Vortex (ZNR) 156');
    expect(d.name).toBe('Mono-Red Aggro');
    expect(d.unparsed).toEqual([]);
    expect(d.main).toEqual([{ name: 'Monastery Swiftspear', quantity: 4 }]);
    expect(d.side).toEqual([{ name: 'Roiling Vortex', quantity: 2 }]);
  });

  it('has no name for lists that do not give one, even with a card called Name…', () => {
    expect(parseDeck('4 Lightning Bolt\nName Sticker Goblin').name).toBeUndefined();
  });

  it('puts an Arena companion in the sideboard once, whether or not the sideboard repeats it', () => {
    const listed = parseDeck('Companion\n1 Lurrus of the Dream-Den (IKO) 226\n\nDeck\n4 Ragavan, Nimble Pilferer (MH2) 138\n\nSideboard\n1 Lurrus of the Dream-Den (IKO) 226\n2 Fury (MH2) 126');
    expect(listed.main).toEqual([{ name: 'Ragavan, Nimble Pilferer', quantity: 4 }]);
    expect(listed.side).toEqual([
      { name: 'Lurrus of the Dream-Den', quantity: 1 },
      { name: 'Fury', quantity: 2 },
    ]);
    const only = parseDeck('Companion\n1 Lurrus of the Dream-Den\n\nDeck\n4 Ragavan, Nimble Pilferer');
    expect(only.main).toEqual([{ name: 'Ragavan, Nimble Pilferer', quantity: 4 }]);
    expect(only.side).toEqual([{ name: 'Lurrus of the Dream-Den', quantity: 1 }]);
  });

  it('round-trips through formatDeck', () => {
    const d = parseDeck(formatDeck([{ name: 'Island', quantity: 4 }], [{ name: 'Fury', quantity: 2 }]));
    expect(d.main).toEqual([{ name: 'Island', quantity: 4 }]);
    expect(d.side).toEqual([{ name: 'Fury', quantity: 2 }]);
  });
});

describe('renameCard', () => {
  it('renames every line for the card and leaves the rest as written', () => {
    const list = 'Deck\n4 Lightning Blot (2X2) 117\n4x Counterspell\n// 4 Lightning Blot\n\nSideboard\n1 lightning blot\nSB: 2 Lightning Blot';
    expect(renameCard(list, 'Lightning Blot', 'Lightning Bolt')).toBe(
      'Deck\n4 Lightning Bolt\n4x Counterspell\n// 4 Lightning Blot\n\nSideboard\n1 Lightning Bolt\nSB: 2 Lightning Bolt',
    );
  });

  it('matches two-part names however they were written', () => {
    expect(renameCard('2 Fire/Icee', 'Fire // Icee', 'Fire // Ice')).toBe('2 Fire // Ice');
  });

  it('parses the fixed list with the counts kept', () => {
    const d = parseDeck(renameCard('3 Opt\n1 Optt', 'Optt', 'Opt'));
    expect(d.main).toEqual([{ name: 'Opt', quantity: 4 }]);
  });
});
