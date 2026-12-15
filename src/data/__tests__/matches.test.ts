import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../db';
import { createDeck, deleteMatch, saveDeckList, saveMatch } from '../repo';

const match = (id: string, won = 2) => ({ id, at: 1, opponent: 'Burn', won, lost: 1, note: '' });

describe('saving match results', () => {
  it('adds, corrects and removes results, and keeps them when the list changes', async () => {
    const id = await createDeck({ name: 'Test', format: 'modern', main: [{ name: 'Island', quantity: 60 }], side: [] });
    // Two at once: neither may overwrite the other.
    await Promise.all([saveMatch(id, match('a')), saveMatch(id, match('b'))]);
    expect((await db.decks.get(id))!.matches).toHaveLength(2);

    await saveMatch(id, match('a', 0));
    await saveDeckList(id, { main: [{ name: 'Island', quantity: 59 }], side: [] }, 'cut one');
    const stored = (await db.decks.get(id))!.matches!;
    expect(stored.map((m) => [m.id, m.won])).toEqual([
      ['a', 0],
      ['b', 2],
    ]);

    await deleteMatch(id, 'a');
    expect((await db.decks.get(id))!.matches!.map((m) => m.id)).toEqual(['b']);
  });
});
