import { describe, expect, it } from 'vitest';
import { checkDeck, copyLimit, formatProblem, legalityCheckedAt, problems, tournamentProblems } from '../legality';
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

  it('still checks the format for cards that lift the copy limit', () => {
    const rats = card('Relentless Rats', { oracleText: 'A deck can have any number of cards named Relentless Rats.', legalities: { modern: 'legal', standard: 'not_legal' } });
    const main = [{ name: 'Relentless Rats', quantity: 60, card: rats }];
    expect(problems(checkDeck(main, [], 'modern'))).toEqual([]);
    expect(problems(checkDeck(main, [], 'standard')).map((c) => c.text)).toEqual(['Relentless Rats is not legal in Standard']);
  });

  it('allows "up to seven" cards their own limit', () => {
    const dwarves = card('Seven Dwarves', { oracleText: 'Seven Dwarves gets +1/+1 for each other creature named Seven Dwarves you control.\nA deck can have up to seven cards named Seven Dwarves.' });
    expect(copyLimit(dwarves, 'legal')).toBe(7);
    const filler = [{ name: 'Island', quantity: 53, card: card('Island', { typeLine: 'Basic Land — Island' }) }];
    expect(problems(checkDeck([...filler, { name: 'Seven Dwarves', quantity: 7, card: dwarves }], [], 'modern'))).toEqual([]);
    expect(problems(checkDeck([...filler, { name: 'Seven Dwarves', quantity: 7, card: dwarves }], [{ name: 'Seven Dwarves', quantity: 1, card: dwarves }], 'modern')).map((c) => c.detail)).toEqual(['max 7']);
  });

  it('limits restricted cards to one and leaves basics unlimited', () => {
    expect(copyLimit(card('Ancestral Recall'), 'restricted')).toBe(1);
    expect(copyLimit(card('Island', { typeLine: 'Basic Land — Island' }), 'legal')).toBe(Infinity);
    expect(copyLimit(undefined, undefined)).toBe(4);
  });

  it('names why a card cannot be played', () => {
    const c = card('Bolt', { legalities: { modern: 'legal', vintage: 'restricted', pioneer: 'not_legal', legacy: 'banned' } });
    expect(formatProblem(c, 'modern')).toBeUndefined();
    expect(formatProblem(c, 'vintage')).toBeUndefined();
    expect(formatProblem(c, 'pioneer')).toBe('not legal');
    expect(formatProblem(c, 'legacy')).toBe('banned');
    expect(formatProblem(c, 'other')).toBeUndefined();
    expect(formatProblem(undefined, 'modern')).toBeUndefined();
  });

  it('puts banned cards first among what keeps a deck out of a tournament, sideboard included', () => {
    const main = [{ name: 'Bolt', quantity: 5, card: card('Bolt') }];
    const side = [{ name: 'Breach', quantity: 1, card: card('Breach', { legalities: { modern: 'banned' } }) }];
    const texts = tournamentProblems({ format: 'modern' }, main, side).map((c) => c.text);
    expect(texts).toEqual(['Breach is banned in Modern', 'Main deck has 5 cards', '5 copies of Bolt across main and sideboard']);
  });

  it('leaves unfinished decks and decks without a format alone', () => {
    const main = [{ name: 'Breach', quantity: 1, card: card('Breach', { legalities: { modern: 'banned' } }) }];
    expect(tournamentProblems({ format: 'modern', status: 'building' }, main, [])).toEqual([]);
    expect(tournamentProblems({ format: 'other' }, main, [])).toEqual([]);
  });

  it('dates the check by the oldest card, and not at all when a card is unknown', () => {
    const a = { name: 'A', quantity: 1, card: card('A', { fetchedAt: 200 }) };
    const b = { name: 'B', quantity: 1, card: card('B', { fetchedAt: 100 }) };
    expect(legalityCheckedAt([a, b])).toBe(100);
    expect(legalityCheckedAt([a, { name: 'C', quantity: 1 }])).toBeUndefined();
    expect(legalityCheckedAt([])).toBeUndefined();
  });
});
