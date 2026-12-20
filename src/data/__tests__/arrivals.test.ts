import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { takeFromWishlist, undoTaken } from '../arrivals';
import { db } from '../db';
import { addToCollection, addToWishlist } from '../repo';

const wished = async () => Object.fromEntries((await db.wishlist.toArray()).map((r) => [r.name, r.quantity]));
const owned = async () => Object.fromEntries((await db.collection.toArray()).map((r) => [r.name, r.quantity]));
const wishRows = async () => (await db.wishlist.toArray()).map(({ updatedAt: _, ...r }) => r);

beforeEach(async () => {
  await db.wishlist.clear();
  await db.collection.clear();
  await addToCollection([{ name: 'Opt', quantity: 1 }]);
  await addToWishlist('d', [
    { name: 'Opt', quantity: 3, priceUsd: 0.2 },
    { name: 'Fury', quantity: 4 },
  ]);
});

it('keeps what did not arrive on the list, and undo puts everything back', async () => {
  const before = await wishRows();
  const taken = await takeFromWishlist([{ key: 'opt', quantity: 3 }, { key: 'fury', quantity: 1 }], true);
  expect(await wished()).toEqual({ Fury: 3 });
  expect(await owned()).toEqual({ Opt: 4, Fury: 1 });

  await undoTaken(taken);
  expect(await wishRows()).toEqual(before);
  expect(await owned()).toEqual({ Opt: 1 });
});

it('never takes more than the list holds, and skips cards no longer on it', async () => {
  await takeFromWishlist([{ key: 'fury', quantity: 9 }, { key: 'abrade', quantity: 2 }], true);
  expect(await wished()).toEqual({ Opt: 3 });
  expect(await owned()).toEqual({ Opt: 1, Fury: 4 });
});

it('removing a card leaves the collection alone, and can be undone', async () => {
  const taken = await takeFromWishlist([{ key: 'opt', quantity: 3 }], false);
  expect(await wished()).toEqual({ Fury: 4 });
  await undoTaken(taken);
  expect(await wished()).toEqual({ Opt: 3, Fury: 4 });
  expect(await owned()).toEqual({ Opt: 1 });
});

it('undo keeps copies added to either side in the meantime', async () => {
  const taken = await takeFromWishlist([{ key: 'opt', quantity: 3 }], true);
  await addToCollection([{ name: 'Opt', quantity: 2 }]);
  await addToWishlist('other', [{ name: 'Opt', quantity: 1 }]);
  await undoTaken(taken);
  expect(await owned()).toEqual({ Opt: 3 });
  const row = (await db.wishlist.get('opt'))!;
  expect(row.quantity).toBe(4);
  expect(row.decks.map((d) => d.deckId).sort()).toEqual(['d', 'other']);
});

it('adds to a collection row stored under the card’s full name', async () => {
  await addToCollection([{ name: 'Sink into Stupor // Soporific Springs', quantity: 1 }]);
  await addToWishlist(null, [{ name: 'Sink into Stupor', quantity: 2 }]);
  await takeFromWishlist([{ key: 'sink into stupor', quantity: 2 }], true);
  expect(await owned()).toEqual({ Opt: 1, 'Sink into Stupor // Soporific Springs': 3 });
});
