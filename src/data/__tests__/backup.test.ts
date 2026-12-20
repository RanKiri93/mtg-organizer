import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../db';
import { createBackup, previewRestore, restoreBackup } from '../backup';
import { createDeck, deleteDeck, saveDeckList, saveMatch, setOwned } from '../repo';
import { parseBackup } from '../../lib/backup';

describe('backing up and restoring', () => {
  it('brings back a deleted deck and lost cards, and keeps changes made since', async () => {
    const keepId = await createDeck({ name: 'Tempo', format: 'modern', main: [{ name: 'Island', quantity: 60 }], side: [] });
    const lostId = await createDeck({ name: 'Burn', format: 'modern', main: [{ name: 'Lightning Bolt', quantity: 4 }], side: [], gamePlan: 'Go face' });
    await setOwned('Island', 20);
    await setOwned('Lightning Bolt', 4);
    await db.chats.put({ deckId: lostId, messages: [{ role: 'user', content: 'Hi' }], seen: null, applied: [], cost: 0.01, updatedAt: 1 });

    const file = JSON.stringify(await createBackup());

    // Afterwards: one deck deleted, one changed, the bolts sold off, more islands bought.
    await new Promise((r) => setTimeout(r, 5));
    await deleteDeck(lostId);
    await saveDeckList(keepId, { main: [{ name: 'Island', quantity: 61 }], side: [] }, 'one more');
    await setOwned('Lightning Bolt', 0);
    await setOwned('Island', 24);

    const backup = parseBackup(file);
    const preview = await previewRestore(backup);
    expect(preview.decks.add.map((d) => d.name)).toEqual(['Burn']);
    expect(preview.decks.keep).toBe(1);

    await restoreBackup(backup);
    const burn = await db.decks.get(lostId);
    expect(burn).toMatchObject({ name: 'Burn', gamePlan: 'Go face', main: [{ name: 'Lightning Bolt', quantity: 4 }] });
    // Stamped as changed now, so sync treats it as newer than the deletion.
    expect(burn!.updatedAt).toBeGreaterThan(backup.savedAt);
    expect((await db.decks.get(keepId))!.main).toEqual([{ name: 'Island', quantity: 61 }]);
    expect((await db.collection.get('lightning bolt'))!.quantity).toBe(4);
    expect((await db.collection.get('island'))!.quantity).toBe(24);
    expect((await db.chats.get(lostId))!.messages).toHaveLength(1);

    // Restoring the same file again changes nothing.
    const again = await restoreBackup(backup);
    expect(again.decks.add.length + again.decks.update.length + again.collection.add.length + again.collection.update.length).toBe(0);
  });

  it("keeps a match that's only here when the backup's copy of the deck is newer", async () => {
    const id = await createDeck({ name: 'Elves', format: 'modern', main: [], side: [] });
    const backup = await createBackup();
    const copy = backup.decks.find((d) => d.id === id)!;
    Object.assign(copy, { gamePlan: 'Go wide', updatedAt: Date.now() + 60_000 });
    await saveMatch(id, { id: 'm', at: 1, opponent: 'Tron', won: 2, lost: 0, note: '' });
    await restoreBackup(backup);
    expect(await db.decks.get(id)).toMatchObject({ gamePlan: 'Go wide', matches: [{ id: 'm' }] });
  });
});
