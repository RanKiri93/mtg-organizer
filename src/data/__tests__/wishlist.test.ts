import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addToWishlist, removeFromWishlist, setWishQuantity } from '../repo';
import { wishedFor } from '../../lib/wishlist';

const wished = async (deckId: string) => Object.fromEntries(wishedFor(await db.wishlist.toArray(), deckId));

describe('putting a deck’s missing cards on the wish list', () => {
  beforeEach(() => db.wishlist.clear());

  it('can be undone without touching copies wanted for other reasons', async () => {
    await addToWishlist('other', [{ name: 'Consider', quantity: 2 }]);
    await addToWishlist(null, [{ name: 'Opt', quantity: 1 }]);
    const before = (await db.wishlist.toArray()).map(({ updatedAt: _, ...r }) => r);
    const lines = [{ name: 'Consider', quantity: 4 }, { name: 'Opt', quantity: 3 }, { name: 'Abrade', quantity: 2 }];
    await addToWishlist('d', lines);
    expect(await wished('d')).toEqual({ consider: 4, opt: 4, abrade: 2 });

    await removeFromWishlist('d', lines);
    expect((await db.wishlist.toArray()).map(({ updatedAt: _, ...r }) => r)).toEqual(before);
  });

  it('undoing after a card was taken off the list leaves it off', async () => {
    const lines = [{ name: 'Opt', quantity: 3 }];
    await addToWishlist('d', lines);
    await setWishQuantity('opt', 0);
    await removeFromWishlist('d', lines);
    expect(await db.wishlist.count()).toBe(0);
  });

  it('counts copies added by hand, not another deck’s, and respects a lowered quantity', async () => {
    await addToWishlist('other', [{ name: 'Consider', quantity: 2 }]);
    expect(await wished('d')).toEqual({ consider: 0 });
    await addToWishlist('d', [{ name: 'Opt', quantity: 4 }]);
    await setWishQuantity('opt', 1);
    expect(await wished('d')).toEqual({ consider: 0, opt: 1 });
  });
});
