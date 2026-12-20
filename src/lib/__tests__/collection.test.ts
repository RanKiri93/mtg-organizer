import { describe, expect, it } from 'vitest';
import { collectionCsv, collectionRows, filterRows, listed, sortRows } from '../collection';
import { readCsv } from '../importCollection';
import type { Card } from '../scryfall';

const own = (name: string, quantity: number) => ({ key: name.toLowerCase(), name, quantity });
const deck = (id: string, main: [number, string][], side: [number, string][] = []) => {
  const list = (l: [number, string][]) => l.map(([quantity, name]) => ({ quantity, name }));
  return { id, name: `Deck ${id}`, main: list(main), side: list(side) };
};
const priced = (usd?: number, eur?: number) => ({ typeLine: 'Instant', priceUsd: usd, priceEur: eur }) as Card;
const names = (rows: { row: { name: string } }[]) => rows.map((r) => r.row.name);

const FULL = 'Sink into Stupor // Soporific Springs';
const rows = collectionRows(
  [own('Lightning Bolt', 4), own('Island', 2), own(FULL, 3), own('Opt', 4), own('Shock', 1)],
  [deck('a', [[3, 'Lightning Bolt'], [10, 'Island'], [2, 'Sink into Stupor']], [[1, 'Lightning Bolt']]), deck('b', [[2, 'Lightning Bolt'], [1, FULL], [0, 'Opt']])],
  new Map([['lightning bolt', priced(1.5)], ['opt', priced(0.2)], ['shock', priced(undefined, 9)]]),
);
const get = (name: string) => rows.find((r) => r.row.name === name)!;

describe('collection rows', () => {
  it('adds up main deck and sideboard, per deck', () => {
    expect(get('Lightning Bolt').uses).toEqual([{ deckId: 'a', name: 'Deck a', quantity: 4 }, { deckId: 'b', name: 'Deck b', quantity: 2 }]);
    expect(get('Lightning Bolt')).toMatchObject({ needed: 6, short: 2 });
  });

  it('matches two-part cards in either spelling', () => {
    expect(get(FULL)).toMatchObject({ needed: 3, short: 0 });
  });

  it('never calls basic lands short', () => {
    expect(get('Island')).toMatchObject({ needed: 10, short: 0 });
  });

  it('lets copies of one deck share their cards', () => {
    const copy = (id: string, n: number) => ({ ...deck(id, [[n, 'Opt']]), copyOf: 'a' });
    const opt = (decks: Parameters<typeof collectionRows>[1]) => collectionRows([own('Opt', 4)], decks, new Map())[0];
    expect(opt([deck('a', [[4, 'Opt']]), copy('a2', 3)])).toMatchObject({ needed: 4, short: 0 });
    // The original may have been deleted; an unrelated deck still needs its own.
    expect(opt([copy('a2', 3), copy('a3', 4), deck('b', [[2, 'Opt']])])).toMatchObject({ needed: 6, short: 2 });
  });

  it('counts the copies left over with every deck built', () => {
    const r = collectionRows([own('Opt', 10), own('Shock', 3), own('Bolt', 4), own('Island', 50)], [deck('a', [[4, 'Opt'], [4, 'Bolt']]), deck('b', [[2, 'Opt']])], new Map());
    expect(r.map((x) => x.spare)).toEqual([4, 3, 0, 0]);
    expect(listed(filterRows(r, 'spare'), 'spare').map((x) => [x.name, x.quantity])).toEqual([['Opt', 4], ['Shock', 3]]);
    expect(listed(filterRows(r, 'used'), 'used').map((x) => x.quantity)).toEqual([10, 4]);
  });

  it('never counts a spare copy twice when a card is stored under two spellings', () => {
    const r = collectionRows([own('Sink into Stupor', 2), own(FULL, 3)], [deck('a', [[1, FULL]])], new Map());
    expect(r.map((x) => x.spare)).toEqual([2, 2]);
  });

  it('writes a spreadsheet the importer reads back', () => {
    const items = [
      { name: 'Ragavan, Nimble Pilferer', quantity: 2, card: priced(30) },
      { name: 'Henzie "Toolbox" Torre', quantity: 1 },
      { name: "Lim-Dûl's Vault", quantity: 1, card: priced(undefined, 2.5) },
      { name: FULL, quantity: 3 },
    ];
    const csv = collectionCsv(items);
    expect(csv).toContain('2,"Ragavan, Nimble Pilferer",30.00,USD\r\n');
    expect(csv).toContain("1,Lim-Dûl's Vault,2.50,EUR\r\n");
    expect(readCsv(csv)).toEqual({ entries: items.map(({ name, quantity }) => ({ name, quantity })), unparsed: [], onLists: 0 });
  });

  it('filters by use and by name', () => {
    expect(names(filterRows(rows, 'used'))).toEqual(['Lightning Bolt', 'Island', FULL]);
    expect(names(filterRows(rows, 'unused'))).toEqual(['Opt', 'Shock']);
    expect(names(filterRows(rows, 'short'))).toEqual(['Lightning Bolt']);
    expect(names(filterRows(rows, 'all', ' SPRINGS '))).toEqual([FULL]);
    expect(names(filterRows(collectionRows([own('Lórien Revealed', 1), own('Opt', 1)], [], new Map()), 'all', 'lorien'))).toEqual(['Lórien Revealed']);
  });

  it('sorts by name, or dearest first with unpriced cards last', () => {
    expect(names(sortRows(rows, 'name'))).toEqual(['Island', 'Lightning Bolt', 'Opt', 'Shock', FULL]);
    expect(names(sortRows(rows, 'price'))).toEqual(['Lightning Bolt', 'Opt', 'Shock', 'Island', FULL]);
  });
});
