// Two-part cards ("Sink into Stupor // Soporific Springs") are often listed by
// their front alone. Both spellings have to count as the same card everywhere.
import { describe, expect, it } from 'vitest';
import { cardsToBuy, deckCost } from '../buildPlan';
import { applyChanges, parseGuide } from '../deckChat/tools';
import { diffDeck } from '../deckDiff';
import { draftReducer, pairChanges, startDraft } from '../draft';
import { exportDeck } from '../exportDeck';
import { afterSideboarding, staleLines } from '../guides';
import { checkDeck, problems } from '../legality';
import { OwnedMap } from '../owned';
import { parseDeck } from '../parseDeck';
import { sameCard, type Card } from '../scryfall';

const FULL = 'Sink into Stupor // Soporific Springs';
const FRONT = 'Sink into Stupor';
const card: Card = {
  key: FULL.toLowerCase(), id: '', oracleId: '', name: FULL, manaCost: '{1}{U}{U}', cmc: 3, typeLine: 'Instant // Land', oracleText: '',
  colors: ['U'], colorIdentity: ['U'], legalities: { modern: 'legal' }, priceUsd: 10, fetchedAt: 0,
};

describe('two-part card names', () => {
  it('counts owned copies under either spelling, adding up rows stored under both', () => {
    const owned = new OwnedMap([{ name: FULL, quantity: 2 }, { name: FRONT, quantity: 1 }]);
    expect([owned.get(FULL), owned.get(FRONT), owned.get('sink into stupor'), owned.get('Island')]).toEqual([3, 3, 3, undefined]);
    expect(deckCost([{ name: FRONT, quantity: 4, card }], owned, true).cost).toBe(10);
    expect(cardsToBuy([{ name: FRONT, quantity: 4, card }], owned, new Map()).map((l) => l.quantity)).toEqual([1]);
    expect(cardsToBuy([{ name: FRONT, quantity: 4, card }], owned, new Map([['sink into stupor', 1]]))).toEqual([]);
  });

  it('holds the four-copy limit across spellings', () => {
    const found = problems(checkDeck([{ name: FRONT, quantity: 4, card }], [{ name: FULL, quantity: 1, card }], 'modern')).map((c) => c.text);
    expect(found).toContain(`5 copies of ${FRONT} across main and sideboard`);
  });

  it('edits the line already in the deck instead of adding a second one', () => {
    const lists = { main: [{ name: FRONT, quantity: 2 }], side: [] };
    const next = draftReducer(startDraft(lists), { type: 'adjust', name: FULL, board: 'main', delta: 1 }).lists;
    expect(next.main).toEqual([{ name: FRONT, quantity: 3 }]);
    expect(diffDeck(lists, next)).toEqual([{ name: FRONT, board: 'main', delta: 1 }]);
    expect(diffDeck(lists, { main: [{ name: FULL, quantity: 2 }], side: [] })).toEqual([]);
    expect(applyChanges(lists, [{ name: FULL, board: 'main', delta: -2 }])).toEqual({ main: [], side: [] });
  });

  it('keeps both lines apart in an older deck that already has the card twice', () => {
    const main = [{ name: FRONT, quantity: 2 }, { name: FULL, quantity: 1 }, { name: 'Island', quantity: 4 }];
    expect(draftReducer(startDraft({ main, side: [] }), { type: 'adjust', name: FULL, board: 'main', delta: -1 }).lists.main.map((e) => e.quantity)).toEqual([2, 0, 4]);
    const guide = { id: 'g', opponent: 'Burn', in: [{ name: 'Fury', quantity: 1 }], out: [{ name: 'Island', quantity: 1 }], notes: '' };
    expect(afterSideboarding(main, [{ name: 'Fury', quantity: 1 }], guide).map((e) => e.quantity)).toEqual([2, 1, 3, 1]);
  });

  it('still shows a swap as a pair', () => {
    const changes = [{ name: 'Island', board: 'main' as const, delta: -1 }, { name: FRONT, board: 'main' as const, delta: 1 }];
    const { pairs, singles } = pairChanges(changes, [{ out: { name: 'Island', board: 'main' }, in: { name: FULL, board: 'main' } }]);
    expect([pairs.length, singles]).toEqual([1, []]);
  });

  it('keeps sideboard plans working when the list spells the card differently', () => {
    const main = [{ name: 'Island', quantity: 4 }];
    const side = [{ name: FRONT, quantity: 2 }];
    const guide = { id: 'g', opponent: 'Burn', in: [{ name: FULL, quantity: 2 }], out: [{ name: 'Island', quantity: 2 }], notes: '' };
    expect(staleLines(guide, main, side)).toEqual([]);
    expect(afterSideboarding(main, side, guide)).toEqual([{ name: 'Island', quantity: 2 }, { name: FRONT, quantity: 2 }]);
    expect(parseGuide({ ...guide }, { main, side })).toMatchObject({ in: [{ name: FRONT, quantity: 2 }] });
  });

  it('reads split cards the way MTGO writes them, so an exported list can be imported again', () => {
    const list = [{ name: 'Fire // Ice', quantity: 4 }];
    expect(parseDeck(exportDeck(list, [], 'mtgo')).main).toEqual(list);
    expect(parseDeck('2 Fire//Ice\n1 Fire // Ice\n1 Fire').main).toEqual(list);
  });

  it('leaves alone the cards that really have slashes in their name', () => {
    const names = ['SP//dr, Piloted by Peni', 'Summon: Choco/Mog'];
    expect(parseDeck(names.map((n) => `1 ${n}`).join('\n')).main.map((e) => e.name)).toEqual(names);
  });
});

describe('names typed without their accents', () => {
  it('are the same card, also with other apostrophes and hyphens', () => {
    const same = [['Lorien Revealed', 'Lórien Revealed'], ['Troll of Khazad dum', 'Troll of Khazad-dûm'], ['Urza’s Saga', "Urza's Saga"], ['Will o the Wisp', "Will-o'-the-Wisp"], ['Ætherling', 'Aetherling']];
    for (const [a, b] of same) expect(sameCard(a, b), a).toBe(true);
  });

  it('never mixes up real cards whose names are nearly alike', () => {
    const apart = [['Lava Axe', 'Lava, Axe'], ['_____', '______'], ['Fire // Ice', 'Firebolt']];
    for (const [a, b] of apart) expect(sameCard(a, b), a).toBe(false);
  });

  it('count together for copies owned and the four-copy limit', () => {
    expect(new OwnedMap([{ name: 'Lórien Revealed', quantity: 4 }]).get('Lorien Revealed')).toBe(4);
    const lorien = { ...card, name: 'Lórien Revealed' };
    const found = problems(checkDeck([{ name: 'Lorien Revealed', quantity: 4, card: lorien }], [{ name: 'Lórien Revealed', quantity: 1, card: lorien }], 'modern'));
    expect(found.map((c) => c.text)).toContain('5 copies of Lorien Revealed across main and sideboard');
  });
});
