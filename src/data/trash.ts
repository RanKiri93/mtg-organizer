// Deleted decks stay on this device for a while, so a delete can be undone.
// Used by repo (deleting here) and sync (a delete made on another device).
import { db } from './db';

export const TRASH_DAYS = 30;
const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000;

/**
 * Removes a deck and its chat, keeping both in the trash. Call it inside a
 * transaction that covers decks, chats and trash, or on its own.
 */
export async function moveToTrash(id: string, deletedAt: number) {
  await db.transaction('rw', db.decks, db.chats, db.trash, async () => {
    const deck = await db.decks.get(id);
    if (!deck) return;
    const chat = await db.chats.get(id);
    await db.trash.put({ id, deck, ...(chat ? { chat } : {}), deletedAt });
    await db.decks.delete(id);
    await db.chats.delete(id);
    // Forget whatever has been in the trash too long.
    await db.trash.where('deletedAt').below(Date.now() - TRASH_MS).delete();
  });
}

/** Whether a deck deleted at this time is still kept. */
export const stillKept = (deletedAt: number, now = Date.now()) => deletedAt >= now - TRASH_MS;
