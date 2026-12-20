// What sync does when a deck was changed on two devices, with the cloud played
// by an in-memory stand-in. sync.test.ts covers the real thing in the emulators.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deck } from '../db';

const cloud = vi.hoisted(() => {
  type Change = { type: string; doc: { id: string; data: () => unknown } };
  const docs = new Map<string, unknown>();
  let deckListener: ((changes: Change[]) => void) | undefined;
  let writes = 0;
  const change = (id: string): Change => {
    const data = structuredClone(docs.get(id));
    return { type: 'modified', doc: { id, data: () => data } };
  };
  return {
    docs,
    writes: () => writes,
    /** Another device's write landing on the server; this device hears of it. */
    arrive: (id: string, data: unknown) => {
      docs.set(id, structuredClone(data));
      deckListener?.([change(id)]);
    },
    write: (path: string, id: string, data: unknown) => {
      if (!path.endsWith('decks')) return;
      writes++;
      docs.set(id, structuredClone(data));
      deckListener?.([change(id)]);
    },
    listen: (path: string, next: (snap: unknown) => void) => {
      const snap = (changes: Change[]) => ({ metadata: { fromCache: false, hasPendingWrites: false }, docs: path.endsWith('decks') ? [...docs.keys()].map((id) => change(id).doc) : [], docChanges: () => changes });
      if (path.endsWith('decks')) deckListener = (c) => next(snap(c));
      next(snap(path.endsWith('decks') ? [...docs.keys()].map(change) : []));
      return () => {};
    },
  };
});
vi.mock('../firebase', () => ({ cloudConfigured: true, cloud: () => ({ fs: {} }) }));
vi.mock('firebase/firestore', () => ({
  collection: (_fs: unknown, ...path: string[]) => path.join('/'),
  doc: (path: string, id: string) => ({ path, id, parent: { id: path.split('/').at(-1) } }),
  onSnapshot: (path: string, _o: unknown, next: (s: unknown) => void) => cloud.listen(path, next),
  setDoc: async (ref: { path: string; id: string }, data: unknown) => cloud.write(ref.path, ref.id, data),
  writeBatch: () => {
    const jobs: (() => void)[] = [];
    return { set: (ref: { path: string; id: string }, data: unknown) => jobs.push(() => cloud.write(ref.path, ref.id, data)), commit: async () => jobs.forEach((j) => j()) };
  },
}));

const { db } = await import('../db');
const { createDeck, deleteMatch, saveMatch, updateDeck } = await import('../repo');
const { startSync, stopSync } = await import('../sync');
const { editTimes } = await import('../../lib/mergeDeck');

const match = (id: string) => ({ id, at: 1, opponent: 'Tron', won: 2, lost: 1, note: '' });
const onServer = (id: string) => cloud.docs.get(id) as Deck;
/** The deck as the other device saves it after a change. */
const elsewhere = (d: Deck, changes: Partial<Deck>, at: number): Deck => {
  const next = { ...d, ...changes };
  return { ...next, edited: editTimes(d, next, at), updatedAt: at };
};

let id: string;
let shared: Deck;
beforeEach(async () => {
  vi.stubGlobal('window', new EventTarget());
  stopSync();
  cloud.docs.clear();
  await db.decks.clear();
  startSync('me');
  id = await createDeck({ name: 'Burn', format: 'modern', main: [{ name: 'Lightning Bolt', quantity: 4 }], side: [] });
  await vi.waitFor(() => expect(onServer(id)).toBeTruthy());
  shared = (await db.decks.get(id))!;
});

describe('a deck changed on two devices', () => {
  it('keeps a plan written here when an offline phone later uploads its whole copy with a match', async () => {
    await updateDeck(id, { gamePlan: 'Go face' });
    cloud.arrive(id, elsewhere(shared, { matches: [match('phone')] }, Date.now() + 1000));
    await vi.waitFor(() => expect(onServer(id)).toMatchObject({ gamePlan: 'Go face', matches: [match('phone')] }));
    expect(await db.decks.get(id)).toMatchObject({ gamePlan: 'Go face', matches: [match('phone')] });
  });

  it('also when the phone made its change first', async () => {
    const phone = elsewhere(shared, { matches: [match('phone')] }, shared.updatedAt + 1);
    await updateDeck(id, { gamePlan: 'Go face' });
    await saveMatch(id, match('here'));
    cloud.arrive(id, phone);
    await vi.waitFor(() => expect(onServer(id).matches?.map((m) => m.id).sort()).toEqual(['here', 'phone']));
    expect(onServer(id).gamePlan).toBe('Go face');
  });

  it("doesn't bring a deleted match back, and settles instead of writing forever", async () => {
    await saveMatch(id, match('gone'));
    const both = (await db.decks.get(id))!;
    await deleteMatch(id, 'gone');
    cloud.arrive(id, elsewhere(both, { mulligan: 'Keep two lands' }, Date.now() + 1000));
    await vi.waitFor(() => expect(onServer(id)).toMatchObject({ mulligan: 'Keep two lands', matches: [] }));
    const writes = cloud.writes();
    await new Promise((r) => setTimeout(r, 100));
    expect(cloud.writes()).toBe(writes);
  });

  it('still deletes a deck that was deleted elsewhere', async () => {
    cloud.arrive(id, { id, deleted: true, updatedAt: Date.now() + 1000 });
    await vi.waitFor(async () => expect(await db.decks.get(id)).toBeUndefined());
  });
});
