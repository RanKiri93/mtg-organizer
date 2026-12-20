import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addToCollection, addToWishlist } from '../repo';

const FULL = 'Sink into Stupor // Soporific Springs';
const FRONT = 'Sink into Stupor';
const short = (rows: { name: string; quantity: number }[]) => rows.map((r) => [r.name, r.quantity]);

describe('storing two-part cards', () => {
  beforeEach(async () => {
    await db.collection.clear();
    await db.wishlist.clear();
  });

  it('tops up the owned row whichever way the name is written', async () => {
    await addToCollection([{ name: FULL, quantity: 1 }]);
    await addToCollection([{ name: FRONT, quantity: 2 }, { name: 'Island', quantity: 3 }, { name: 'island', quantity: 1 }]);
    expect(short(await db.collection.orderBy('key').toArray())).toEqual([['Island', 4], [FULL, 3]]);
  });

  it('keeps one row when one list uses both spellings', async () => {
    await addToCollection([{ name: FRONT, quantity: 1 }, { name: FULL, quantity: 1 }]);
    expect(short(await db.collection.toArray())).toEqual([[FRONT, 2]]);
  });

  it('keeps one wish-list entry, with every deck that wants it', async () => {
    await addToWishlist('a', [{ name: FULL, quantity: 1 }]);
    await addToWishlist('b', [{ name: FRONT, quantity: 2 }]);
    const rows = await db.wishlist.toArray();
    expect(short(rows)).toEqual([[FULL, 3]]);
    expect(rows[0].decks).toEqual([{ deckId: 'a', quantity: 1 }, { deckId: 'b', quantity: 2 }]);
  });

  it('keeps one owned row with or without the accents, under the name and key it already had', async () => {
    await addToCollection([{ name: 'Lórien Revealed', quantity: 1 }]);
    await addToCollection([{ name: 'Lorien Revealed', quantity: 3 }]);
    expect(await db.collection.toArray()).toMatchObject([{ key: 'lórien revealed', name: 'Lórien Revealed', quantity: 4 }]);
  });
});
