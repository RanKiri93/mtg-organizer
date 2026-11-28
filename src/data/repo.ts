import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { db, type Deck, type DeckRevision, type OwnedCard } from './db';
import { diffDeck, withoutEmpty } from '../lib/deckDiff';
import { CARD_VERSION, cardKey, fetchCardsByName, type Card } from '../lib/scryfall';
import type { DeckEntry } from '../lib/parseDeck';
import type { ResolvedEntry } from '../lib/stats';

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
  return deck.id;
}

export async function updateDeck(id: string, changes: Partial<Omit<Deck, 'id' | 'createdAt'>>) {
  await db.decks.update(id, { ...changes, updatedAt: Date.now() });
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
  return db.transaction('rw', db.decks, async () => {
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
}

export const deleteDeck = (id: string) => db.decks.delete(id);

export const useDecks = () => useLiveQuery(() => db.decks.orderBy('updatedAt').reverse().toArray());

/** `undefined` while loading, `null` when the deck doesn't exist. */
export const useDeck = (id: string | undefined) =>
  useLiveQuery(async () => (id ? ((await db.decks.get(id)) ?? null) : null), [id]);

// --- Cards -----------------------------------------------------------------

/**
 * Make sure every named card is in the local cache, fetching missing or stale
 * ones from Scryfall. Returns the names Scryfall couldn't find.
 */
export async function ensureCards(names: string[]): Promise<string[]> {
  const keys = [...new Set(names.map(cardKey))];
  const cached = await db.cards.bulkGet(keys);
  const stale = keys.filter((_, i) => !cached[i] || cached[i]!.v !== CARD_VERSION || Date.now() - cached[i]!.fetchedAt > CARD_TTL_MS);
  if (!stale.length) return [];

  const wanted = names.filter((n, i, all) => stale.includes(cardKey(n)) && all.findIndex((m) => cardKey(m) === cardKey(n)) === i);
  // The batch endpoint finds split/MDFC cards by their front face only ("Fire", not "Fire // Ice").
  const query = new Map(wanted.map((n) => [n.split(' // ')[0], n]));
  const { found, notFound: missedFronts } = await fetchCardsByName([...query.keys()]);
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

  useEffect(() => {
    if (!names.length) return;
    let cancelled = false;
    ensureCards(names)
      .then((m) => !cancelled && setMissing(m))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [names]);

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

// --- Collection ------------------------------------------------------------

export async function setOwned(name: string, quantity: number) {
  const key = cardKey(name);
  if (quantity <= 0) await db.collection.delete(key);
  else await db.collection.put({ key, name, quantity });
}

export async function addToCollection(entries: DeckEntry[]) {
  await db.transaction('rw', db.collection, async () => {
    for (const e of entries) {
      const key = cardKey(e.name);
      const existing = await db.collection.get(key);
      await db.collection.put({ key, name: e.name, quantity: (existing?.quantity ?? 0) + e.quantity });
    }
  });
}

export const useCollection = () => useLiveQuery(() => db.collection.orderBy('key').toArray());

export function useOwnedMap(): Map<string, number> | undefined {
  const rows = useCollection();
  return useMemo(() => rows && new Map(rows.map((r: OwnedCard) => [r.key, r.quantity])), [rows]);
}
