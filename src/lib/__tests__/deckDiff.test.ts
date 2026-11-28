import { describe, expect, it } from 'vitest';
import { adjust, diffDeck, formatChange, withoutEmpty } from '../deckDiff';

const deck = {
  main: [
    { name: "Mishra's Bauble", quantity: 4 },
    { name: 'Island', quantity: 3 },
  ],
  side: [{ name: 'Fury', quantity: 2 }],
};

describe('deck diff', () => {
  it('reports removals before additions, per board', () => {
    let main = adjust(deck.main, "Mishra's Bauble", -1);
    main = adjust(main, 'Otawara, Soaring City', 1);
    const side = adjust(deck.side, 'Fury', -2);
    expect(diffDeck(deck, { main, side }).map(formatChange)).toEqual(["−1 Mishra's Bauble", '+1 Otawara, Soaring City', '−2 Fury']);
  });

  it('keeps removed cards at 0 until cleaned, and never goes negative', () => {
    const main = adjust(adjust(deck.main, 'Island', -5), 'Island', 0);
    expect(main.find((e) => e.name === 'Island')?.quantity).toBe(0);
    expect(withoutEmpty(main).map((e) => e.name)).toEqual(["Mishra's Bauble"]);
  });

  it('finds no changes when edits cancel out', () => {
    const main = adjust(adjust(deck.main, 'Island', 1), 'Island', -1);
    expect(diffDeck(deck, { main, side: deck.side })).toEqual([]);
  });
});
