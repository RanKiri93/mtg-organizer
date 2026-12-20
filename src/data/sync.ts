// Keeps the local IndexedDB copy and the signed-in user's Firestore data in step.
//
// The app keeps reading and writing IndexedDB (so it stays fast and works
// offline); this module mirrors those writes up and applies remote changes
// down. For cards the newer `updatedAt` wins. Two copies of a deck are merged
// (see ../lib/mergeDeck), because a whole deck going up from a device that was
// offline would otherwise wipe out what another device changed meanwhile.
// Deletions are kept as tombstones so another device can't bring them back.
//
// Firestore layout, all under users/{uid}:
//   decks/{deckId}        one document per deck, or { id, deleted, updatedAt }
//   collection/shard-{n}  { cards: { [cardKey]: { name, quantity, updatedAt } } }
//                         16 shards, so opening the app costs 16 reads rather
//                         than one per owned card; quantity 0 means removed.
//   wishlist/shard-{n}    { cards: { [cardKey]: WishItem without key } }, the
//                         same way; decks is an array so a merge replaces it.
import { useSyncExternalStore } from 'react';
import { collection, doc, onSnapshot, setDoc, writeBatch, type DocumentChange, type Firestore, type QuerySnapshot } from 'firebase/firestore';
import { db, type Deck, type OwnedCard, type WishItem } from './db';
import { cloud } from './firebase';
import { mergeDecks, sameDeck } from '../lib/mergeDeck';
import { moveToTrash } from './trash';

// --- Status ----------------------------------------------------------------

export type SyncState = 'off' | 'connecting' | 'synced' | 'uploading' | 'offline' | 'error';
export interface SyncStatus {
  state: SyncState;
  error?: string;
}

let status: SyncStatus = { state: 'off' };
const listeners = new Set<() => void>();
function setStatus(next: SyncStatus) {
  if (next.state === status.state && next.error === status.error) return;
  status = next;
  listeners.forEach((l) => l());
}
export const useSyncStatus = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => status,
  );

// --- Session ---------------------------------------------------------------

interface Session {
  uid: string;
  fs: Firestore;
  stop: () => void;
}
let session: Session | undefined;

type DeckDoc = Deck | { id: string; deleted: true; updatedAt: number };
interface OwnedDoc {
  name: string;
  quantity: number;
  updatedAt: number;
}
interface Shard {
  cards?: Record<string, OwnedDoc>;
}

const SHARDS = 16;
const shardOf = (key: string) => {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return `shard-${(h >>> 0) % SHARDS}`;
};

const decksCol = (s: Session) => collection(s.fs, 'users', s.uid, 'decks');
const shardsCol = (s: Session) => collection(s.fs, 'users', s.uid, 'collection');
const wishCol = (s: Session) => collection(s.fs, 'users', s.uid, 'wishlist');

type WishDoc = Omit<WishItem, 'key'>;
interface WishShard {
  cards?: Record<string, WishDoc>;
}
/** Firestore refuses undefined fields. */
const wishDoc = (w: WishItem): WishDoc => {
  const { key: _key, ...rest } = w;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as WishDoc;
};

function fail(e: unknown) {
  console.error('[sync]', e);
  setStatus({ state: 'error', error: e instanceof Error ? e.message : String(e) });
}

// Remote changes are applied one batch at a time, in arrival order.
let applying: Promise<unknown> = Promise.resolve();
const enqueue = (job: () => Promise<void>) => (applying = applying.then(job).catch(fail));

export function startSync(uid: string) {
  if (session?.uid === uid) return;
  stopSync();
  const services = cloud();
  if (!services) return;
  const s: Session = { uid, fs: services.fs, stop: () => {} };
  session = s;
  setStatus({ state: 'connecting' });

  const meta = { decks: { fromCache: true, pending: false }, cards: { fromCache: true, pending: false }, wish: { fromCache: true, pending: false } };
  const updateStatus = () => {
    if (status.state === 'error') return;
    const m = [meta.decks, meta.cards, meta.wish];
    if (m.some((x) => x.pending)) setStatus({ state: 'uploading' });
    else if (m.some((x) => x.fromCache)) setStatus({ state: navigator.onLine ? 'connecting' : 'offline' });
    else setStatus({ state: 'synced' });
  };
  const track = (which: keyof typeof meta, snap: QuerySnapshot) => {
    meta[which] = { fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites };
    updateStatus();
  };

  let firstDecks = true;
  const stopDecks = onSnapshot(
    decksCol(s),
    { includeMetadataChanges: true },
    (snap) => {
      track('decks', snap);
      const changes = snap.docChanges();
      const all = firstDecks ? new Set(snap.docs.map((d) => d.id)) : undefined;
      firstDecks = false;
      if (changes.length || all) enqueue(() => applyDecks(changes, all));
    },
    fail,
  );

  let firstCards = true;
  const stopCards = onSnapshot(
    shardsCol(s),
    { includeMetadataChanges: true },
    (snap) => {
      track('cards', snap);
      const changes = snap.docChanges();
      const all = firstCards ? new Set(snap.docs.flatMap((d) => Object.keys((d.data() as Shard).cards ?? {}))) : undefined;
      firstCards = false;
      if (changes.length || all) enqueue(() => applyCards(changes, all));
    },
    fail,
  );

  let firstWish = true;
  const stopWish = onSnapshot(
    wishCol(s),
    { includeMetadataChanges: true },
    (snap) => {
      track('wish', snap);
      const changes = snap.docChanges();
      const all = firstWish ? new Set(snap.docs.flatMap((d) => Object.keys((d.data() as WishShard).cards ?? {}))) : undefined;
      firstWish = false;
      if (changes.length || all) enqueue(() => applyWish(changes, all));
    },
    fail,
  );

  const onNetwork = () => updateStatus();
  window.addEventListener('online', onNetwork);
  window.addEventListener('offline', onNetwork);
  s.stop = () => {
    stopDecks();
    stopCards();
    stopWish();
    window.removeEventListener('online', onNetwork);
    window.removeEventListener('offline', onNetwork);
  };
}

export function stopSync() {
  session?.stop();
  session = undefined;
  setStatus({ state: 'off' });
}

// --- Applying remote changes ----------------------------------------------

/** `allRemote` is given on the first snapshot: local decks not in it are uploaded. */
async function applyDecks(changes: DocumentChange[], allRemote?: Set<string>) {
  const upload: Deck[] = [];
  await db.transaction('rw', db.decks, db.chats, db.trash, async () => {
    for (const ch of changes) {
      const id = ch.doc.id;
      const local = await db.decks.get(id);
      if (ch.type === 'removed') {
        // Hard-deleted in the console: follow it.
        if (local) await db.decks.delete(id);
        continue;
      }
      const remote = ch.doc.data() as DeckDoc;
      if ('deleted' in remote) {
        // Deleted on another device: keep it restorable here too, unless it was changed here since.
        if (local && local.updatedAt > remote.updatedAt) upload.push(local);
        else if (local) await moveToTrash(id, remote.updatedAt);
      } else if (!local) await db.decks.put(remote);
      else {
        const merged = mergeDecks(local, remote);
        if (!sameDeck(merged, local)) await db.decks.put(merged);
        if (!sameDeck(merged, remote)) upload.push(merged);
      }
    }
    if (allRemote) for (const d of await db.decks.toArray()) if (!allRemote.has(d.id)) upload.push(d);
  });
  await writeMany(upload.map((d) => (s) => [doc(decksCol(s), d.id), d]));
}

async function applyCards(changes: DocumentChange[], allRemote?: Set<string>) {
  const upload: OwnedCard[] = [];
  await db.transaction('rw', db.collection, async () => {
    for (const ch of changes) {
      if (ch.type === 'removed') continue;
      const cards = (ch.doc.data() as Shard).cards ?? {};
      const keys = Object.keys(cards);
      const locals = await db.collection.bulkGet(keys);
      const puts: OwnedCard[] = [];
      const deletes: string[] = [];
      keys.forEach((key, i) => {
        const remote = cards[key];
        const local = locals[i];
        if (local && (local.updatedAt ?? 0) > remote.updatedAt) upload.push(local);
        else if (remote.quantity <= 0) {
          if (local) deletes.push(key);
        } else if (!local || local.quantity !== remote.quantity || local.name !== remote.name) {
          puts.push({ key, name: remote.name, quantity: remote.quantity, updatedAt: remote.updatedAt });
        }
      });
      if (puts.length) await db.collection.bulkPut(puts);
      if (deletes.length) await db.collection.bulkDelete(deletes);
    }
    if (allRemote) for (const c of await db.collection.toArray()) if (!allRemote.has(c.key)) upload.push(c);
  });
  await writeMany(upload.map((c) => (s) => [doc(shardsCol(s), shardOf(c.key)), ownedShard(c.key, c.name, c.quantity, c.updatedAt ?? Date.now())]));
}

async function applyWish(changes: DocumentChange[], allRemote?: Set<string>) {
  const upload: WishItem[] = [];
  await db.transaction('rw', db.wishlist, async () => {
    for (const ch of changes) {
      if (ch.type === 'removed') continue;
      const cards = (ch.doc.data() as WishShard).cards ?? {};
      const keys = Object.keys(cards);
      const locals = await db.wishlist.bulkGet(keys);
      const puts: WishItem[] = [];
      const deletes: string[] = [];
      keys.forEach((key, i) => {
        const remote = cards[key];
        const local = locals[i];
        if (local && local.updatedAt > remote.updatedAt) upload.push(local);
        else if (remote.quantity <= 0) {
          if (local) deletes.push(key);
        } else if (!local || local.updatedAt < remote.updatedAt) puts.push({ ...remote, key });
      });
      if (puts.length) await db.wishlist.bulkPut(puts);
      if (deletes.length) await db.wishlist.bulkDelete(deletes);
    }
    if (allRemote) for (const w of await db.wishlist.toArray()) if (!allRemote.has(w.key)) upload.push(w);
  });
  await writeMany(upload.map((w) => (s) => [doc(wishCol(s), shardOf(w.key)), { cards: { [w.key]: wishDoc(w) } }]));
}

// --- Pushing local changes -------------------------------------------------

const ownedShard = (key: string, name: string, quantity: number, updatedAt: number): Shard => ({
  cards: { [key]: { name, quantity, updatedAt } },
});

type Write = (s: Session) => [ReturnType<typeof doc>, object];

/**
 * Queue writes without waiting for the server: offline, Firestore holds them
 * (across restarts too) and sends them when it reconnects. Shard writes merge,
 * so they only touch the cards they name.
 */
async function writeMany(writes: Write[]) {
  const s = session;
  if (!s || !writes.length) return;
  for (let i = 0; i < writes.length; i += 400) {
    const batch = writeBatch(s.fs);
    for (const w of writes.slice(i, i + 400)) {
      const [ref, data] = w(s);
      batch.set(ref, data, { merge: ref.parent.id === 'collection' || ref.parent.id === 'wishlist' });
    }
    batch.commit().catch(fail);
  }
}

export function pushDeck(deck: Deck) {
  const s = session;
  if (s) setDoc(doc(decksCol(s), deck.id), deck).catch(fail);
}

export function pushDeckDeleted(id: string, updatedAt: number) {
  const s = session;
  if (s) setDoc(doc(decksCol(s), id), { id, deleted: true, updatedAt }).catch(fail);
}

/** Pushes wish-list entries; a removed entry goes up as a tombstone with quantity 0. */
export function pushWish(items: WishItem[]) {
  writeMany(items.map((w) => (s) => [doc(wishCol(s), shardOf(w.key)), { cards: { [w.key]: wishDoc(w) } }]));
}

/** One write per shard rather than per card, so importing thousands of cards costs at most 16 writes. */
export function ownedShards(rows: Pick<OwnedCard, 'key' | 'name' | 'quantity'>[], updatedAt: number): Map<string, Required<Shard>> {
  const shards = new Map<string, Required<Shard>>();
  for (const { key, name, quantity } of rows) {
    const shard = shards.get(shardOf(key)) ?? { cards: {} };
    shard.cards[key] = { name, quantity, updatedAt };
    shards.set(shardOf(key), shard);
  }
  return shards;
}

export function pushOwned(rows: Pick<OwnedCard, 'key' | 'name' | 'quantity'>[], updatedAt: number) {
  writeMany([...ownedShards(rows, updatedAt)].map(([shard, data]) => (s) => [doc(shardsCol(s), shard), data]));
}
