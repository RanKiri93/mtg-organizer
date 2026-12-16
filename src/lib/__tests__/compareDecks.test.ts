import { describe, expect, it } from 'vitest';
import { closestDecks, compareBoard, copyName, sharedCopies } from '../compareDecks';
import { parseDeck } from '../parseDeck';

const deck = (id: string, list: string) => ({ id, ...parseDeck(list) });
const FULL = 'Sink into Stupor // Soporific Springs';

const a = deck('a', `4 Opt\n4 Lightning Bolt\n2 Sink into Stupor\n10 Island\n\nSideboard\n2 Abrade`);
const b = deck('b', `4 Opt\n3 Lightning Bolt\n2 ${FULL}\n3 Shock\n10 Island`);

describe('comparing decks', () => {
  it('lists what the first deck has more of, then the second, then what is equal', () => {
    expect(compareBoard(a, b, 'main')).toEqual([
      { name: 'Lightning Bolt', a: 4, b: 3 },
      { name: 'Shock', a: 0, b: 3 },
      { name: 'Island', a: 10, b: 10 },
      { name: 'Opt', a: 4, b: 4 },
      { name: 'Sink into Stupor', a: 2, b: 2 },
    ]);
    expect(compareBoard(a, b, 'side')).toEqual([{ name: 'Abrade', a: 2, b: 0 }]);
  });

  it('counts shared copies in either spelling', () => {
    expect(sharedCopies(a.main, b.main)).toBe(4 + 3 + 2 + 10);
  });

  it('puts the most similar deck first, not counting basics and leaving out the deck itself', () => {
    const basics = deck('basics', '40 Island');
    expect(closestDecks(a, [a, basics, deck('one', '1 Opt'), b]).map((d) => d.id)).toEqual(['b', 'one', 'basics']);
  });

  it('finds a free name for a copy', () => {
    expect(copyName('Burn', ['Burn'])).toBe('Burn (copy)');
    expect(copyName('Burn (copy)', ['Burn', 'burn (copy)'])).toBe('Burn (copy 2)');
  });
});
