import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { db, type Deck, type DeckChat, type DeckRevision, type MatchResult, type OwnedCard, type WishItem } from './db';
import { diffDeck, withoutEmpty } from '../lib/deckDiff';
import { CARD_VERSION, cardKey, sameCardKey, fetchCardsByName, type Card } from '../lib/scryfall';
import type { DeckEntry } from '../lib/parseDeck';
import { OwnedMap } from '../lib/owned';
import type { ResolvedEntry } from '../lib/stats';
import { pushDeck, pushDeckDeleted, pushOwned, pushWish } from './sync';
import { planImport, planUndo, type ImportMode, type OwnedChange } from '../lib/importCollection';
import { mergeWish, type WishLine } from '../lib/wishlist';

const CARD_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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
  const { id: _id, createdAt: _c, updatedAt: _u, matches: _m, history: _h, ...rest } = deck;
  const note = `Copied from ${deck.name}`;
  return createDeck({ ...rest, name, copyOf: deck.copyOf ?? deck.id, history: [{ id: crypto.randomUUID(), at: Date.now(), note, changes: [] }] });
}

export async function updateDeck(id: string, changes: Partial<Omit<Deck, 'id' | 'createdAt'>>) {
  await db.decks.update(id, { ...changes, updatedAt: Date.now() });
  await pushStoredDeck(id);
}

async function pushStoredDeck(id: string) {
  const deck = await db.decks.get(id);
  if (deck) pushDeck(deck);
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
  const changed = await db.transaction('rw', db.decks, async () => {
    const deck = await db.decks.get(id);
    if (!deck) throw new Error('Deck not found');
    const next = { main: withoutEmpty(lists.main), side: withoutEmpty(lists.side) };
    const changes = diffDeck(deck, next);
    const revision: DeckRevision = { id: crypto.randomUUID(), at: Date.now(), note: note.trim(), changes, ...meta };
    await db.decks.update(id, {
      ...extra,
      ...next,
      ...(changes.length ? { history: [...(deck.history ?? []), revision] } : {}),
      updatedAt: Date.now(),
    });
    return changes.length > 0;
  });
  await pushStoredDeck(id);
  return changed;
}

/** Reads and writes in one step, so two results saved together are both kept. */
async function changeMatches(deckId: string, change: (matches: MatchResult[]) => MatchResult[]) {
  await db.transaction('rw', db.decks, async () => {
    const deck = await db.decks.get(deckId);
    if (!deck) throw new Error('Deck not found');
    await db.decks.update(deckId, { matches: change(deck.matches ?? []), updatedAt: Date.now() });
  });
  await pushStoredDeck(deckId);
}

/** Adds a match result, or replaces the one with the same id. */
export const saveMatch = (deckId: string, match: MatchResult) =>
  changeMatches(deckId, (ms) => (ms.some((m) => m.id === match.id) ? ms.map((m) => (m.id === match.id ? match : m)) : [...ms, match]));

export const deleteMatch = (deckId: string, matchId: string) => changeMatches(deckId, (ms) => ms.filter((m) => m.id !== matchId));

export async function deleteDeck(id: string) {
  await db.decks.delete(id);
  await db.chats.delete(id);
  pushDeckDeleted(id, Date.now());
}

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
export async function ensureCards(names: string[], onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const keys = [...new Set(names.map(cardKey))];
  const cached = await db.cards.bulkGet(keys);
  const stale = keys.filter((_, i) => !cached[i] || cached[i]!.v !== CARD_VERSION || Date.now() - cached[i]!.fetchedAt > CARD_TTL_MS);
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
  const { found, notFound: missedFronts } = result;
  const notFound = missedFronts.map((f) => query.get(f) ?? f);

  // Scryfall returns canonical names ("Delver of Secrets // Insectile Aberration"),
  // so also store each card under the name the deck asked for.
  const rows: Card[] = [];
  for (const card of found) {
    rows.push(card);
    const front = cardKey(card.name.split(' // ')[0]);
    if (front !== card.key && stale.includes(front)) rows.push({ ...card, key: front });
  }
  await db.cards.bulkPut(rows);
  return notFound;
}

/** Store cards fetched elsewhere (e.g. search results) so decks can use them without another lookup. */
export async function cacheCards(cards: Card[]) {
  if (cards.length) await db.cards.bulkPut(cards);
}

/** Resolve deck entries against the card cache, fetching what's missing. */
export function useResolvedEntries(entries: DeckEntry[] | undefined) {
  const names = useMemo(() => entries?.map((e) => e.name) ?? [], [entries]);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState<string>();

  // Bumped when the device comes back online after a failed lookup, to try again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!names.length) return;
    let cancelled = false;
    ensureCards(names)
      .then((m) => {
        if (cancelled) return;
        setMissing(m);
        setError(undefined);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [names, attempt]);

  useEffect(() => {
    if (!error) return;
    const retry = () => setAttempt((n) => n + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [error]);

  const cards = useLiveQuery(() => db.cards.bulkGet(names.map(cardKey)), [names]);
  const resolved = useMemo<ResolvedEntry[] | undefined>(() => {
    // The live query can briefly still hold the previous names' result: only pair cards that match.
    if (!entries || !cards || cards.length !== names.length) return undefined;
    if (cards.some((c, i) => c && c.key !== cardKey(names[i]))) return undefined;
    return entries.map((e, i) => ({ ...e, card: cards[i] ?? undefined }));
  }, [entries, cards, names]);
  return { entries: resolved, missing, error };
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

/** Changes how many copies are wanted; 0 removes the entry. */
export async function setWishQuantity(key: string, quantity: number) {
  const row = await db.wishlist.get(key);
  if (!row) return;
  const next = { ...row, quantity: Math.max(0, quantity), updatedAt: Date.now() };
  if (next.quantity === 0) await db.wishlist.delete(key);
  else await db.wishlist.put(next);
  pushWish([next]);
}

/** Bought: the copies go into the collection and the entry leaves the list. */
export async function gotWish(key: string) {
  const row = await db.wishlist.get(key);
  if (!row) return;
  await addToCollection([{ name: row.name, quantity: row.quantity }]);
  await setWishQuantity(key, 0);
}
