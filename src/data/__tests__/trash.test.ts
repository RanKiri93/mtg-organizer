import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, type DeckChat } from '../db';
import { createDeck, deleteDeck, forgetDeletedDeck, restoreDeck, saveMatch } from '../repo';
import { moveToTrash, stillKept, TRASH_DAYS } from '../trash';

const DAY = 24 * 60 * 60 * 1000;
const chat = (deckId: string): DeckChat => ({ deckId, messages: [{ role: 'user', content: 'hi' }], seen: null, applied: [], cost: 0.01, updatedAt: 1 });

beforeEach(async () => {
  await Promise.all([db.decks.clear(), db.chats.clear(), db.trash.clear()]);
});

describe('deleting a deck', () => {
  it('keeps it, with its chat, and restores it exactly as it was', async () => {
    const id = await createDeck({ name: 'Burn', format: 'modern', main: [{ name: 'Lightning Bolt', quantity: 4 }], side: [], gamePlan: 'Go face' });
    await saveMatch(id, { id: 'm', at: 1, opponent: 'Tron', won: 2, lost: 1, note: '' });
    await db.chats.put(chat(id));
    const before = (await db.decks.get(id))!;

    await deleteDeck(id);
    expect(await db.decks.get(id)).toBeUndefined();
    expect(await db.chats.get(id)).toBeUndefined();
    const kept = (await db.trash.get(id))!;
    expect(kept.deck).toEqual(before);
    expect(kept.chat?.messages).toHaveLength(1);

    await restoreDeck(id);
    const back = (await db.decks.get(id))!;
    const { updatedAt, ...rest } = back;
    const { updatedAt: oldUpdatedAt, ...beforeRest } = before;
    expect(rest).toEqual(beforeRest);
    // Newer than the deletion, so sync puts it back on other devices.
    expect(updatedAt).toBeGreaterThan(kept.deletedAt);
    expect(updatedAt).toBeGreaterThanOrEqual(oldUpdatedAt);
    expect(await db.chats.get(id)).toEqual(chat(id));
    expect(await db.trash.count()).toBe(0);
  });

  it('can be forgotten for good', async () => {
    const id = await createDeck({ name: 'Burn', format: 'modern', main: [], side: [] });
    await deleteDeck(id);
    await forgetDeletedDeck(id);
    expect(await db.trash.count()).toBe(0);
    await expect(restoreDeck(id)).rejects.toThrow();
  });

  it(`drops decks deleted more than ${TRASH_DAYS} days ago`, async () => {
    const now = Date.now();
    expect(stillKept(now - (TRASH_DAYS - 1) * DAY, now)).toBe(true);
    expect(stillKept(now - (TRASH_DAYS + 1) * DAY, now)).toBe(false);

    const old = await createDeck({ name: 'Old', format: 'modern', main: [], side: [] });
    const recent = await createDeck({ name: 'Recent', format: 'modern', main: [], side: [] });
    const fresh = await createDeck({ name: 'Fresh', format: 'modern', main: [], side: [] });
    await moveToTrash(old, now - (TRASH_DAYS + 1) * DAY);
    await moveToTrash(recent, now - DAY);
    await deleteDeck(fresh);
    expect((await db.trash.toArray()).map((t) => t.deck.name).sort()).toEqual(['Fresh', 'Recent']);
  });

  it('ignores a deck that is already gone', async () => {
    await moveToTrash('nope', Date.now());
    expect(await db.trash.count()).toBe(0);
  });
});
