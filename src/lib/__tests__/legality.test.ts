import { describe, expect, it } from 'vitest';
import { checkDeck, problems } from '../legality';
import type { Card } from '../scryfall';

const card = (name: string, over: Partial<Card> = {}): Card => ({
  key: name, id: '', oracleId: '', name, manaCost: '', cmc: 1, typeLine: 'Instant', oracleText: '',
  colors: [], colorIdentity: [], legalities: { modern: 'legal', pauper: 'not_legal' }, fetchedAt: 0, ...over,
});

describe('legality', () => {
  it('passes a legal 60-card deck', () => {
    const main = [{ name: 'Island', quantity: 56, card: card('Island', { typeLine: 'Basic Land — Island' }) }, { name: 'Bolt', quantity: 4, card: card('Bolt') }];
    expect(problems(checkDeck(main, [], 'modern'))).toEqual([]);
  });

  it('flags size, copies across boards and format legality', () => {
    const main = [{ name: 'Bolt', quantity: 4, card: card('Bolt') }];
    const side = [{ name: 'Bolt', quantity: 1, card: card('Bolt') }];
    const texts = problems(checkDeck(main, side, 'pauper')).map((c) => c.text);
    expect(texts).toEqual(['Main deck has 4 cards', 'Bolt is not legal in Pauper', '5 copies of Bolt across main and sideboard']);
  });
});
