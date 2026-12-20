import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { db, type Deck, type DeckChat, type DeckRevision, type MatchResult, type OwnedCard, type WishItem } from './db';
import { diffDeck, withoutEmpty } from '../lib/deckDiff';
import { editTimes } from '../lib/mergeDeck';
import { CARD_VERSION, cardKey, sameCardKey, fetchCardsByName, type Card } from '../lib/scryfall';
import type { DeckEntry } from '../lib/parseDeck';
import { OwnedMap } from '../lib/owned';
import type { ResolvedEntry } from '../lib/stats';
import { moveToTrash, stillKept } from './trash';
import { pushDeck, pushDeckDeleted, pushOwned, pushWish } from './sync';
import { planImport, planUndo, type ImportMode, type OwnedChange } from '../lib/importCollection';
import { mergeWish, unmergeWish, type WishLine } from '../lib/wishlist';

const DAY_MS = 24 * 60 * 60 * 1000;
const CARD_TTL_MS = 7 * DAY_MS;

// --- Decks -----------------------------------------------------------------

export type NewDeck = Pick<Deck, 'name' | 'format' | 'main' | 'side'> & Partial<Deck>;

export async function createDeck(input: NewDeck): Promise<string> {
  const now = Date.now();
  const deck: Deck = {
    id: crypto.randomUUID(),
    archetype: '',
    description: '',
    gamePlan: '',
    mulligan: '',
    sideboardGuides: [],
    history: [{ id: crypto.randomUUID(), at: now, note: 'Deck created', changes: [] }],
    createdAt: now,
    updatedAt: now,
    ...input,
  };
  await db.decks.add(deck);
  pushDeck(deck);
  return deck.id;
}

/**
 * A copy to try changes on: same cards, notes and sideboard plans, but its own
 * history and no match results, which were played with the original.
 */
export async function copyDeck(id: string, name: string): Promise<string> {
  const deck = await db.decks.get(id);
  if (!deck) throw new Error('Deck not found');
  const { id: _id, createdAt: _c, updatedAt: _u, matches: _m, history: _h, edited: _e, ...rest } = deck;
  const note = `Copied from ${deck.name}`;
  return createDeck({ ...rest, name, copyOf: deck.copyOf ?? deck.id, history: [{ id: crypto.randomUUID(), at: Date.now(), note, changes: [] }] });
}

type DeckChanges = Partial<Omit<Deck, 'id' | 'createdAt' | 'updatedAt' | 'edited'>>;

/**
 * Every change to a stored deck goes through here: it reads and writes in one
 * step, and notes when each thing changed so sync can merge it with changes
 * made on another device. Returns false when there's no such deck.
 */
async function changeDeck(id: string, change: (deck: Deck) => DeckChanges): Promise<boolean> {
  const saved = await db.transaction('rw', db.decks, async () => {
    const deck = await db.decks.get(id);
    if (!deck) return undefined;
    const now = Date.now();
    const next: Deck = { ...deck, ...change(deck) };
    for (const k of Object.keys(next) as (keyof Deck)[]) if (next[k] === undefined) delete next[k];
    next.edited = editTimes(deck, next, now);
    next.updatedAt = Math.max(now, deck.updatedAt + 1);
    await db.decks.put(next);
    return next;
  });
  if (saved) pushDeck(saved);
  return !!saved;
}

export async function updateDeck(id: string, changes: DeckChanges) {
  await changeDeck(id, () => changes);
}

/**
 * Replace a deck's card lists and record the difference as one history entry.
 * Returns false (and records nothing) when the lists didn't actually change.
 */
export async function saveDeckList(
  id: string,
  lists: Pick<Deck, 'main' | 'side'>,
  note: string,
  extra: Partial<Deck> = {},
  meta: Pick<DeckRevision, 'swaps' | 'stats'> = {},
): Promise<boolean> {
  let changed = false;
  const found = await changeDeck(id, (deck) => {
    const next = { main: withoutEmpty(lists.main), side: withoutEmpty(lists.side) };
    const changes = diffDeck(deck, next);
    changed = changes.length > 0;
    if (!changed) return { ...extra, ...next };
    const history = deck.history ?? [];
    // After everything already in the history, even changes from a device whose clock runs ahead.
    const at = Math.max(Date.now(), ...history.map((r) => r.at + 1));
    const revision: DeckRevision = { id: crypto.randomUUID(), at, note: note.trim(), changes, ...meta };
    return { ...extra, ...next, history: [...history, revision] };
  });
  if (!found) throw new Error('Deck not found');
  return changed;
}

async function changeMatches(deckId: string, change: (matches: MatchResult[]) => MatchResult[]) {
  if (!(await changeDeck(deckId, (deck) => ({ matches: change(deck.matches ?? []) })))) throw new Error('Deck not found');
}

/** Adds a match result, or replaces the one with the same id. */
export const saveMatch = (deckId: string, match: MatchResult) =>
  changeMatches(deckId, (ms) => (ms.some((m) => m.id === match.id) ? ms.map((m) => (m.id === match.id ? match : m)) : [...ms, match]));

export const deleteMatch = (deckId: string, matchId: string) => changeMatches(deckId, (ms) => ms.filter((m) => m.id !== matchId));

/** Deletes a deck, keeping it in Recently deleted on this device for a while. */
export async function deleteDeck(id: string) {
  const now = Math.max(Date.now(), ((await db.decks.get(id))?.updatedAt ?? 0) + 1);
  await moveToTrash(id, now);
  pushDeckDeleted(id, now);
}

/** Brings a deleted deck back, with its chat, as it was when deleted. */
export async function restoreDeck(id: string) {
  const deck = await db.transaction('rw', db.decks, db.chats, db.trash, async () => {
    const item = await db.trash.get(id);
    if (!item) throw new Error('Deck not in Recently deleted');
    // Newer than the deletion, so sync brings it back on other devices too.
    const deck = { ...item.deck, updatedAt: Math.max(Date.now(), item.deletedAt + 1) };
    await db.decks.put(deck);
    if (item.chat && !(await db.chats.get(id))) await db.chats.put(item.chat);
    await db.trash.delete(id);
    return deck;
  });
  pushDeck(deck);
}

export const forgetDeletedDeck = (id: string) => db.trash.delete(id);

/** Recently deleted decks, newest first. */
export const useDeletedDecks = () =>
  useLiveQuery(async () => (await db.trash.orderBy('deletedAt').reverse().toArray()).filter((t) => stillKept(t.deletedAt)));

export const useDecks = () => useLiveQuery(() => db.decks.orderBy('updatedAt').reverse().toArray());

/** `undefined` while loading, `null` when the deck doesn't exist. */
export const useDeck = (id: string | undefined) =>
  useLiveQuery(async () => (id ? ((await db.decks.get(id)) ?? null) : null), [id]);

// --- Cards -----------------------------------------------------------------

/**
 * Make sure every named card is in the local cache, fetching missing or stale
 * ones from Scryfall. Returns the names Scryfall couldn't find.
 *
 * Only cards that were never fetched need Scryfall: when it can't be reached
 * (offline, at a game store, or Scryfall down) cards already cached are kept
 * as they are and refreshed on a later call. It throws only if a card has no
 * cached copy at all.
 */
export async function ensureCards(names: string[], onProgress?: (done: number, total: number) => void, maxAge = CARD_TTL_MS): Promise<string[]> {
  const keys = [...new Set(names.map(cardKey))];
  const cached = await db.cards.bulkGet(keys);
  const stale = keys.filter((_, i) => !cached[i] || cached[i]!.v !== CARD_VERSION || Date.now() - cached[i]!.fetchedAt > maxAge);
  if (!stale.length) return [];
  const uncached = keys.filter((_, i) => !cached[i]);

  const wanted = names.filter((n, i, all) => stale.includes(cardKey(n)) && all.findIndex((m) => cardKey(m) === cardKey(n)) === i);
  // The batch endpoint finds split/MDFC cards by their front face only ("Fire", not "Fire // Ice").
  const query = new Map(wanted.map((n) => [n.split(' // ')[0], n]));
  let result: Awaited<ReturnType<typeof fetchCardsByName>>;
  try {
    result = await fetchCardsByName([...query.keys()], onProgress);
  } catch (e) {
    if (uncached.length) throw e;
    return [];
  }

  // Scryfall answers with the official name ("Lórien Revealed", "Delver of Secrets //
  // Insectile Aberration") also when asked for "Lorien Revealed" or one half, so store
  // each card under the name the deck uses too.
  const { found } = result;
  const official = new Set(found.map((c) => c.key));
  const byFront = new Map(found.map((c) => [sameCardKey(c.name), c]));
  const byBack = new Map(found.flatMap((c) => c.name.split(' // ').slice(1).map((back) => [sameCardKey(back), c] as const)));
  const rows: Card[] = [...found];
  const notFound: string[] = [];
  for (const name of wanted) {
    const key = cardKey(name);
    if (official.has(key)) continue;
    const card = byFront.get(sameCardKey(name)) ?? byBack.get(sameCardKey(name));
    if (card) rows.push({ ...card, key });
    else notFound.push(name);
  }
  await db.cards.bulkPut(rows);
  return notFound;
}

/** Store cards fetched elsewhere (e.g. search results) so decks can use them without another lookup. */
export async function cacheCards(cards: Card[]) {
  if (cards.length) await db.cards.bulkPut(cards);
}

/** Keeps the entries' cards in the cache, fetching what's missing or older than `maxAge`. */
function useEnsureCards(entries: DeckEntry[] | undefined, maxAge = CARD_TTL_MS) {
  const names = useMemo(() => entries?.map((e) => e.name) ?? [], [entries]);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState<string>();

  // Bumped when the device comes back online after a failed lookup, to try again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!names.length) return;
    let cancelled = false;
    ensureCards(names, undefined, maxAge)
      .then((m) => {
        if (cancelled) return;
        setMissing(m);
        setError(undefined);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [names, maxAge, attempt]);

  useEffect(() => {
    if (!error) return;
    const retry = () => setAttempt((n) => n + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [error]);

  return { missing, error };
}

/** Like useResolvedEntries, but never asks Scryfall: for pages that fetch the cards of many decks in one go. */
export function useCachedEntries(entries: DeckEntry[] | undefined): ResolvedEntry[] | undefined {
  const names = useMemo(() => entries?.map((e) => e.name) ?? [], [entries]);
  const cards = useLiveQuery(() => db.cards.bulkGet(names.map(cardKey)), [names]);
  return useMemo<ResolvedEntry[] | undefined>(() => {
    // The live query can briefly still hold the previous names' result: only pair cards that match.
    if (!entries || !cards || cards.length !== names.length) return undefined;
    if (cards.some((c, i) => c && c.key !== cardKey(names[i]))) return undefined;
    return entries.map((e, i) => ({ ...e, card: cards[i] ?? undefined }));
  }, [entries, cards, names]);
}

/** Resolve deck entries against the card cache, fetching what's missing. */
export function useResolvedEntries(entries: DeckEntry[] | undefined) {
  const { missing, error } = useEnsureCards(entries);
  return { entries: useCachedEntries(entries), missing, error };
}

/**
 * Fetches the cards of these decks together, refreshing any older than a day:
 * bans and rotations reach the app only with fresh card data.
 */
export function useFreshDeckCards(decks: Pick<Deck, 'main' | 'side'>[] | undefined) {
  const entries = useMemo(() => decks?.flatMap((d) => [...d.main, ...d.side]), [decks]);
  return useEnsureCards(entries, DAY_MS);
}

export const useCard = (name: string | undefined) =>
  useLiveQuery(async () => (name ? await db.cards.get(cardKey(name)) : undefined), [name]);

// --- Deck chat (this device only) ------------------------------------------

/** `undefined` while loading, `null` when there's no conversation yet. */
export const useDeckChat = (deckId: string) => useLiveQuery(async () => (await db.chats.get(deckId)) ?? null, [deckId]);

export async function saveDeckChat(chat: DeckChat) {
  await db.chats.put(chat);
}

export async function clearDeckChat(deckId: string) {
  await db.chats.delete(deckId);
}

/** Cards by the names asked for (fetching any not cached); names Scryfall doesn't know are left out. */
export async function resolveCards(names: string[]): Promise<Map<string, Card>> {
  if (!names.length) return new Map();
  await ensureCards(names);
  const cards = await db.cards.bulkGet(names.map(cardKey));
  return new Map(names.flatMap((n, i) => (cards[i] ? [[n, cards[i]!] as const] : [])));
}

// --- Collection ------------------------------------------------------------

export async function setOwned(name: string, quantity: number) {
  const key = cardKey(name);
  const updatedAt = Date.now();
  if (quantity <= 0) await db.collection.delete(key);
  else await db.collection.put({ key, name, quantity, updatedAt });
  pushOwned([{ key, name, quantity: Math.max(0, quantity) }], updatedAt);
}

/**
 * Finds the stored row for a card, preferring the exact name over another
 * spelling of it, so adding "Sink into Stupor" tops up the row for
 * "Sink into Stupor // Soporific Springs" instead of starting a second one.
 */
function rowFinder<T extends { key: string }>(rows: T[]) {
  const exact = new Map<string, T>();
  const same = new Map<string, string>();
  const add = (row: T) => {
    exact.set(row.key, row);
    if (!same.has(sameCardKey(row.key))) same.set(sameCardKey(row.key), row.key);
  };
  rows.forEach(add);
  const find = (name: string) => exact.get(cardKey(name)) ?? exact.get(same.get(sameCardKey(name)) ?? '');
  return Object.assign(find, { add });
}

export async function addToCollection(entries: DeckEntry[]) {
  const updatedAt = Date.now();
  const rows = await db.transaction('rw', db.collection, async () => {
    const find = rowFinder(await db.collection.toArray());
    const totals = new Map<string, OwnedCard>();
    for (const e of entries) {
      const hit = find(e.name);
      const row = { key: hit?.key ?? cardKey(e.name), name: hit?.name ?? e.name, quantity: (hit?.quantity ?? 0) + e.quantity, updatedAt };
      find.add(row);
      totals.set(row.key, row);
    }
    await db.collection.bulkPut([...totals.values()]);
    return [...totals.values()];
  });
  pushOwned(rows, updatedAt);
}

/** Plans and writes in one step, so the changes returned are exactly the ones made. */
async function changeOwned(plan: (rows: OwnedCard[]) => OwnedChange[]): Promise<OwnedChange[]> {
  const updatedAt = Date.now();
  const changes = await db.transaction('rw', db.collection, async () => {
    const list = plan(await db.collection.toArray());
    await db.collection.bulkPut(list.filter((c) => c.after > 0).map((c) => ({ key: c.key, name: c.name, quantity: c.after, updatedAt })));
    await db.collection.bulkDelete(list.filter((c) => c.after <= 0).map((c) => c.key));
    return list;
  });
  pushOwned(changes.map((c) => ({ key: c.key, name: c.name, quantity: c.after })), updatedAt);
  return changes;
}

/** Brings in a whole collection. Returns what changed, for undoImport. */
export const importCollection = (entries: DeckEntry[], mode: ImportMode) => changeOwned((rows) => planImport(rows, entries, mode));

export const undoImport = (done: OwnedChange[]) => changeOwned((rows) => planUndo(rows, done));

export const useCollection = () => useLiveQuery(() => db.collection.orderBy('key').toArray());

/** Copies owned; `get` takes a name or key in any spelling. */
export function useOwnedMap(): Map<string, number> | undefined {
  const rows = useCollection();
  return useMemo(() => rows && new OwnedMap(rows), [rows]);
}

// --- Wish list -----------------------------------------------------------------

export const useWishlist = () => useLiveQuery(() => db.wishlist.orderBy('key').toArray());

/** Adds cards a deck change brought in (basics and owned copies already left out by the caller), or, with no deck, cards added by hand. */
export async function addToWishlist(deckId: string | null, lines: WishLine[]) {
  if (!lines.length) return;
  const now = Date.now();
  const rows = await db.transaction('rw', db.wishlist, async () => {
    const find = rowFinder(await db.wishlist.toArray());
    const out = new Map<string, WishItem>();
    for (const l of lines) {
      const hit = find(l.name);
      const row = mergeWish(hit, hit?.key ?? cardKey(l.name), deckId, l, now);
      await db.wishlist.put(row);
      find.add(row);
      out.set(row.key, row);
    }
    return [...out.values()];
  });
  pushWish(rows);
}

/** Undoes addToWishlist for a deck. Copies wanted for other reasons stay. */
export async function removeFromWishlist(deckId: string, lines: Pick<WishLine, 'name' | 'quantity'>[]) {
  const now = Date.now();
  const rows = await db.transaction('rw', db.wishlist, async () => {
    const find = rowFinder(await db.wishlist.toArray());
    const out: WishItem[] = [];
    for (const l of lines) {
      const hit = find(l.name);
      if (!hit) continue;
      const row = unmergeWish(hit, deckId, l.quantity, now);
      if (row.quantity === 0) await db.wishlist.delete(row.key);
      else await db.wishlist.put(row);
      out.push(row);
    }
    return out;
  });
  pushWish(rows);
}

/** Changes how many copies are wanted; 0 removes the entry. */
export async function setWishQuantity(key: string, quantity: number) {
  const row = await db.wishlist.get(key);
  if (!row) return;
  const next = { ...row, quantity: Math.max(0, quantity), updatedAt: Date.now() };
  if (next.quantity === 0) await db.wishlist.delete(key);
  else await db.wishlist.put(next);
  pushWish([next]);
}
