// Saving everything to one file, and bringing it back. The rules for what a
// restore changes live in ../lib/backup; this applies them to the database.
import { db } from './db';
import { pushDeck, pushOwned, pushWish } from './sync';
import { mergeDecks } from '../lib/mergeDeck';
import { makeBackup, planRestore, type Backup, type LocalData, type RestorePlan } from '../lib/backup';

async function readLocal(): Promise<LocalData> {
  const [decks, collection, wishlist, chats] = await Promise.all([db.decks.toArray(), db.collection.toArray(), db.wishlist.toArray(), db.chats.toArray()]);
  return { decks, collection, wishlist, chats };
}

export const createBackup = async (): Promise<Backup> => makeBackup(await readLocal());

/** What restoring this backup would change here now. */
export const previewRestore = async (backup: Backup): Promise<RestorePlan> => planRestore(backup, await readLocal());

/**
 * Brings back what the backup holds that is missing here or older here, and
 * returns what it changed. Restored decks and cards are stamped as changed
 * now, so with cloud sync on they reach your other devices and win over a
 * deletion made there.
 */
export async function restoreBackup(backup: Backup): Promise<RestorePlan> {
  const now = Date.now();
  const plan = await db.transaction('rw', [db.decks, db.collection, db.wishlist, db.chats], async () => {
    // Planned inside the transaction, so a change made meanwhile isn't overwritten.
    const plan = planRestore(backup, await readLocal());
    const take = <T,>(p: { add: T[]; update: T[] }) => [...p.add, ...p.update];
    const here = await db.decks.bulkGet(take(plan.decks).map((d) => d.id));
    // A deck that's here too is merged, so a match logged only here isn't lost.
    await db.decks.bulkPut(take(plan.decks).map((d, i) => ({ ...(here[i] ? mergeDecks(here[i], d) : d), updatedAt: now })));
    await db.collection.bulkPut(take(plan.collection).map((c) => ({ ...c, updatedAt: now })));
    await db.wishlist.bulkPut(take(plan.wishlist).map((w) => ({ ...w, updatedAt: now })));
    await db.chats.bulkPut(take(plan.chats));
    return plan;
  });
  const decks = await db.decks.bulkGet([...plan.decks.add, ...plan.decks.update].map((d) => d.id));
  decks.forEach((d) => d && pushDeck(d));
  pushOwned([...plan.collection.add, ...plan.collection.update], now);
  pushWish([...plan.wishlist.add, ...plan.wishlist.update].map((w) => ({ ...w, updatedAt: now })));
  return plan;
}
