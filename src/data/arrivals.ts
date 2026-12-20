// Cards leaving the wish list, because they were bought or no longer wanted,
// and taking that back. The wish list and the collection change in one step,
// so a card can never end up in both or in neither.
import { db, type WishItem } from './db';
import { pushOwned, pushWish } from './sync';
import { planImport, planUndo, type OwnedChange } from '../lib/importCollection';

export interface Taken {
  /** Each entry as it was before, and how many copies came off it. */
  wishes: { before: WishItem; quantity: number }[];
  /** What the collection gained; empty when the cards were only removed. */
  owned: OwnedChange[];
}

async function writeOwned(changes: OwnedChange[], updatedAt: number) {
  await db.collection.bulkPut(changes.filter((c) => c.after > 0).map((c) => ({ key: c.key, name: c.name, quantity: c.after, updatedAt })));
  await db.collection.bulkDelete(changes.filter((c) => c.after <= 0).map((c) => c.key));
}

async function writeWishes(rows: WishItem[]) {
  await db.wishlist.bulkPut(rows.filter((r) => r.quantity > 0));
  await db.wishlist.bulkDelete(rows.filter((r) => r.quantity <= 0).map((r) => r.key));
}

const push = (wishes: WishItem[], owned: OwnedChange[], now: number) => {
  if (wishes.length) pushWish(wishes);
  if (owned.length) pushOwned(owned.map((c) => ({ key: c.key, name: c.name, quantity: c.after })), now);
};

/**
 * Takes copies off the wish list, never more than it holds. With `bought` they
 * go into the collection. Copies still wanted stay on the list.
 */
export async function takeFromWishlist(lines: { key: string; quantity: number }[], bought: boolean): Promise<Taken> {
  const now = Date.now();
  const { taken, rows } = await db.transaction('rw', db.wishlist, db.collection, async () => {
    const stored = await db.wishlist.bulkGet(lines.map((l) => l.key));
    const wishes = lines.flatMap((l, i) => {
      const before = stored[i];
      const quantity = Math.min(l.quantity, before?.quantity ?? 0);
      return before && quantity > 0 ? [{ before, quantity }] : [];
    });
    const owned = bought ? planImport(await db.collection.toArray(), wishes.map((w) => ({ name: w.before.name, quantity: w.quantity })), 'add') : [];
    const rows = wishes.map((w) => ({ ...w.before, quantity: w.before.quantity - w.quantity, updatedAt: now }));
    await writeWishes(rows);
    await writeOwned(owned, now);
    return { taken: { wishes, owned }, rows };
  });
  push(rows, taken.owned, now);
  return taken;
}

/** Puts the copies back on the wish list and out of the collection, keeping anything changed since. */
export async function undoTaken({ wishes, owned }: Taken) {
  const now = Date.now();
  const { rows, changes } = await db.transaction('rw', db.wishlist, db.collection, async () => {
    const stored = await db.wishlist.bulkGet(wishes.map((w) => w.before.key));
    const rows = wishes.map(({ before, quantity }, i): WishItem => {
      const current = stored[i];
      if (!current) return { ...before, quantity, updatedAt: now };
      const missing = before.decks.filter((d) => !current.decks.some((c) => c.deckId === d.deckId));
      return { ...current, quantity: current.quantity + quantity, decks: [...current.decks, ...missing], updatedAt: now };
    });
    const changes = planUndo(await db.collection.toArray(), owned);
    await writeWishes(rows);
    await writeOwned(changes, now);
    return { rows, changes };
  });
  push(rows, changes, now);
}
