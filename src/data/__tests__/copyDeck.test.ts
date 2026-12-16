import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../db';
import { copyDeck, createDeck, saveDeckList, saveMatch } from '../repo';

describe('copying a deck', () => {
  it('brings the cards and notes along, and leaves the history and results behind', async () => {
    const plan = { id: 'g', opponent: 'Burn', in: [], out: [], notes: '' };
    const id = await createDeck({ name: 'Tempo', format: 'modern', main: [{ name: 'Island', quantity: 60 }], side: [{ name: 'Abrade', quantity: 2 }], gamePlan: 'Win', sideboardGuides: [plan], coverCard: 'Island' });
    await saveDeckList(id, { main: [{ name: 'Island', quantity: 61 }], side: [{ name: 'Abrade', quantity: 2 }] }, 'one more');
    await saveMatch(id, { id: 'm', at: 1, opponent: 'Burn', won: 2, lost: 0, note: '' });
    const original = (await db.decks.get(id))!;

    const copyId = await copyDeck(id, 'Tempo 2');
    const copy = (await db.decks.get(copyId))!;
    expect(copy).toMatchObject({ name: 'Tempo 2', copyOf: id, main: original.main, side: original.side, gamePlan: 'Win', sideboardGuides: [plan], coverCard: 'Island' });
    expect(copy.matches).toBeUndefined();
    expect(copy.history!.map((r) => r.note)).toEqual(['Copied from Tempo']);

    // Changing the copy leaves the original alone, and a copy of a copy belongs to the first deck.
    await saveDeckList(copyId, { main: [{ name: 'Island', quantity: 1 }], side: [] }, '');
    expect(await db.decks.get(id)).toEqual(original);
    expect((await db.decks.get(await copyDeck(copyId, 'Tempo 3')))!.copyOf).toBe(id);
  });
});
