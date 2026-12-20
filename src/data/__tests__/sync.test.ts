// Cloud sync against the Firebase emulators. Skipped unless they're running:
//   npm run test:sync     (starts the emulators, runs this file, stops them)
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, inMemoryPersistence, initializeAuth } from 'firebase/auth';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, initializeFirestore, memoryLocalCache, setDoc, terminate, type Firestore } from 'firebase/firestore';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const projectId = 'demo-planeswalk';

/** A separate Firebase client: another device, or another user. */
async function client(name: string, email: string) {
  const app = initializeApp({ apiKey: 'demo-key', projectId, appId: 'demo-app' }, name);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const fs = initializeFirestore(app, { localCache: memoryLocalCache() });
  const [h, p] = host!.split(':');
  connectFirestoreEmulator(fs, h, Number(p));
  const cred = await createUserWithEmailAndPassword(auth, email, 'password123');
  return { app, fs, uid: cred.user.uid };
}

// The app's own Firebase instance (as used by sync.ts), pointed at the emulators.
let appFs: Firestore;
vi.mock('../firebase', () => ({
  cloudConfigured: true,
  cloud: () => ({ fs: appFs }),
}));

const until = async (check: () => Promise<boolean> | boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
};

describe.skipIf(!host)('cloud sync', () => {
  const apps: FirebaseApp[] = [];
  let me: Awaited<ReturnType<typeof client>>;
  let phone: Awaited<ReturnType<typeof client>>; // same account, another device
  let db: typeof import('../db').db;
  let repo: typeof import('../repo');
  let sync: typeof import('../sync');
  let localDeckId: string;

  beforeAll(async () => {
    Object.assign(globalThis, { window: new EventTarget() });
    const email = `u${Date.now()}@example.com`;
    me = await client('me', email);
    appFs = me.fs;
    apps.push(me.app);
    // A second sign-in for the same account, as the phone would do.
    const phoneApp = initializeApp({ apiKey: 'demo-key', projectId, appId: 'demo-app' }, 'phone');
    const phoneAuth = initializeAuth(phoneApp, { persistence: inMemoryPersistence });
    connectAuthEmulator(phoneAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const { signInWithEmailAndPassword } = await import('firebase/auth');
    await signInWithEmailAndPassword(phoneAuth, email, 'password123');
    const phoneFs = initializeFirestore(phoneApp, { localCache: memoryLocalCache() });
    const [h, p] = host!.split(':');
    connectFirestoreEmulator(phoneFs, h, Number(p));
    phone = { app: phoneApp, fs: phoneFs, uid: me.uid };
    apps.push(phoneApp);

    ({ db } = await import('../db'));
    repo = await import('../repo');
    sync = await import('../sync');

    // Data that existed on this device before signing in.
    localDeckId = await repo.createDeck({ name: 'Mono Red', format: 'modern', main: [{ name: 'Lightning Bolt', quantity: 4 }], side: [] });
    await repo.setOwned('Lightning Bolt', 3);
    await repo.setOwned('Fire // Ice', 2);
  });

  afterAll(async () => {
    sync?.stopSync();
    for (const a of apps) {
      await terminate((a.name === 'me' ? me : phone).fs).catch(() => {});
      await deleteApp(a).catch(() => {});
    }
  });

  const remoteDeck = (id: string) => getDoc(doc(phone.fs, 'users', me.uid, 'decks', id));
  const remoteCards = async () => {
    const snap = await getDocs(collection(phone.fs, 'users', me.uid, 'collection'));
    return Object.assign({}, ...snap.docs.map((d) => d.data().cards)) as Record<string, { quantity: number; name: string }>;
  };

  it('uploads what was on the device before sign-in', async () => {
    sync.startSync(me.uid);
    await until(async () => (await remoteDeck(localDeckId)).exists());
    expect((await remoteDeck(localDeckId)).data()?.name).toBe('Mono Red');
    await until(async () => Object.keys(await remoteCards()).length === 2);
    expect(await remoteCards()).toMatchObject({ 'lightning bolt': { quantity: 3 }, 'fire // ice': { quantity: 2, name: 'Fire // Ice' } });
  });

  it('pushes local edits', async () => {
    await repo.updateDeck(localDeckId, { archetype: 'Burn' });
    await until(async () => (await remoteDeck(localDeckId)).data()?.archetype === 'Burn');
    await repo.setOwned('Lightning Bolt', 0);
    await until(async () => (await remoteCards())['lightning bolt']?.quantity === 0);
  });

  it('applies changes made on another device', async () => {
    const now = Date.now() + 1000;
    const deck = { ...(await remoteDeck(localDeckId)).data(), name: 'Boros Burn', updatedAt: now };
    await setDoc(doc(phone.fs, 'users', me.uid, 'decks', localDeckId), deck);
    await until(async () => (await db.decks.get(localDeckId))?.name === 'Boros Burn');

    const newId = 'deck-from-phone';
    await setDoc(doc(phone.fs, 'users', me.uid, 'decks', newId), { ...deck, id: newId, name: 'Elves' });
    await until(async () => (await db.decks.get(newId))?.name === 'Elves');

    // A card added on the phone lands in this device's collection.
    const shards = await getDocs(collection(phone.fs, 'users', me.uid, 'collection'));
    await setDoc(shards.docs[0].ref, { cards: { 'llanowar elves': { name: 'Llanowar Elves', quantity: 4, updatedAt: now } } }, { merge: true });
    await until(async () => (await db.collection.get('llanowar elves'))?.quantity === 4);
    expect(await db.collection.get('lightning bolt')).toBeUndefined();
  });

  it('keeps the newer side when both changed', async () => {
    const old = { ...(await remoteDeck(localDeckId)).data(), name: 'Stale name', updatedAt: 1 };
    await setDoc(doc(phone.fs, 'users', me.uid, 'decks', localDeckId), old);
    // This device has the newer copy, so it wins and is re-uploaded.
    await until(async () => (await remoteDeck(localDeckId)).data()?.name === 'Boros Burn');
    expect((await db.decks.get(localDeckId))?.name).toBe('Boros Burn');
  });

  it('deletes on both sides', async () => {
    await repo.deleteDeck(localDeckId);
    await until(async () => (await remoteDeck(localDeckId)).data()?.deleted === true);
    await setDoc(doc(phone.fs, 'users', me.uid, 'decks', 'deck-from-phone'), { id: 'deck-from-phone', deleted: true, updatedAt: Date.now() + 5000 });
    await until(async () => !(await db.decks.get('deck-from-phone')));
  });

  it('syncs the wish list both ways, with removals', async () => {
    const remoteWish = async () => {
      const snap = await getDocs(collection(phone.fs, 'users', me.uid, 'wishlist'));
      return Object.assign({}, ...snap.docs.map((d) => d.data().cards)) as Record<string, { quantity: number; decks: { deckId: string; quantity: number }[] }>;
    };
    await repo.addToWishlist('d1', [{ name: 'Ragavan, Nimble Pilferer', quantity: 2, priceEur: 40 }]);
    await until(async () => (await remoteWish())['ragavan, nimble pilferer']?.quantity === 2);
    expect((await remoteWish())['ragavan, nimble pilferer'].decks).toEqual([{ deckId: 'd1', quantity: 2 }]);

    // Added on the phone: arrives here.
    const shards = await getDocs(collection(phone.fs, 'users', me.uid, 'wishlist'));
    await setDoc(shards.docs[0].ref, { cards: { 'thoughtseize': { name: 'Thoughtseize', quantity: 1, decks: [], addedAt: 1, updatedAt: Date.now() + 1000 } } }, { merge: true });
    await until(async () => (await db.wishlist.get('thoughtseize'))?.quantity === 1);

    // Bought here: leaves the list on both sides and lands in the collection.
    const { takeFromWishlist } = await import('../arrivals');
    await takeFromWishlist([{ key: 'ragavan, nimble pilferer', quantity: 2 }], true);
    await until(async () => (await remoteWish())['ragavan, nimble pilferer']?.quantity === 0);
    expect((await db.collection.get('ragavan, nimble pilferer'))?.quantity).toBe(2);
  });

  it("doesn't let another account read or write your data", async () => {
    const stranger = await client('stranger', `s${Date.now()}@example.com`);
    apps.push(stranger.app);
    await expect(getDocs(collection(stranger.fs, 'users', me.uid, 'decks'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(stranger.fs, 'users', me.uid, 'decks', 'x'), { id: 'x' })).rejects.toMatchObject({ code: 'permission-denied' });
    await terminate(stranger.fs);
  });
});
