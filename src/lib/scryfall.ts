// Thin client for the public Scryfall API (https://scryfall.com/docs/api).
// Scryfall allows 10 requests a second, but only 2 a second for batch lookups
// (https://scryfall.com/docs/api/rate-limits); we keep to both.

const API = 'https://api.scryfall.com';
const REQUEST_GAP_MS = 100;
const BATCH_GAP_MS = 500;

export interface Card {
  /** Lower-cased card name: our cache key. */
  key: string;
  id: string;
  oracleId: string;
  name: string;
  manaCost: string;
  cmc: number;
  typeLine: string;
  oracleText: string;
  colors: string[];
  colorIdentity: string[];
  artCrop?: string;
  image?: string;
  /** The back face, for double-faced cards that have one (transform, modal double-faced). */
  backImage?: string;
  artist?: string;
  priceUsd?: number;
  /** Cardmarket's price in euros, as Scryfall reports it. */
  priceEur?: number;
  /** This printing's page on Cardmarket. */
  cardmarketUrl?: string;
  legalities: Record<string, string>;
  /** Printed power/toughness/loyalty (strings: "*" and "1+*" exist). Front face for double-faced cards. */
  power?: string;
  toughness?: string;
  loyalty?: string;
  /** Shape version of this cached record; older records are refetched. */
  v?: number;
  fetchedAt: number;
}

/** Bump when Card gains fields, so cached cards get refetched. */
export const CARD_VERSION = 4;

interface ScryfallFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  image_uris?: Record<string, string>;
  artist?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
}

interface ScryfallCard extends ScryfallFace {
  id: string;
  oracle_id?: string;
  cmc: number;
  color_identity: string[];
  card_faces?: ScryfallFace[];
  legalities: Record<string, string>;
  prices: { usd?: string | null; eur?: string | null };
  purchase_uris?: { cardmarket?: string };
}

let nextRequest = 0;
let nextBatch = 0;
async function throttledFetch(url: string, init?: RequestInit, batch = false): Promise<Response> {
  // The slot is taken before waiting, so requests made at the same moment still go out one by one.
  const now = Date.now();
  const at = Math.max(now, nextRequest, batch ? nextBatch : 0);
  // A batch waiting for its turn doesn't hold up searches in the meantime.
  if (batch) nextBatch = at + BATCH_GAP_MS;
  if (!batch || at <= Math.max(now, nextRequest)) nextRequest = at + REQUEST_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
  return fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
}

export const cardKey = (name: string) => name.trim().toLowerCase();

/**
 * One key for a card however its name is written. Two-part cards go by their
 * full name on Scryfall ("Sink into Stupor // Soporific Springs") but by the
 * front alone in most exported lists, so names are compared with this key.
 */
export const sameCardKey = (name: string) => cardKey(name).split(' // ')[0];
export const sameCard = (a: string, b: string) => sameCardKey(a) === sameCardKey(b);

/** A card's line in a list: the one spelled the same if there is one (older decks can hold both spellings), else any spelling. */
export const findCard = <T extends { name: string }>(list: T[], name: string) => list.find((e) => e.name === name) ?? list.find((e) => sameCard(e.name, name));

function toCard(c: ScryfallCard): Card {
  const front = c.card_faces?.[0];
  const faces = c.card_faces ?? [];
  const images = c.image_uris ?? front?.image_uris;
  const join = (pick: (f: ScryfallFace) => string | undefined) =>
    faces.length ? faces.map(pick).filter(Boolean).join(' // ') : '';
  return {
    key: cardKey(c.name),
    id: c.id,
    oracleId: c.oracle_id ?? c.id,
    name: c.name,
    manaCost: c.mana_cost || join((f) => f.mana_cost),
    cmc: c.cmc,
    typeLine: c.type_line || join((f) => f.type_line),
    oracleText: c.oracle_text || join((f) => f.oracle_text),
    colors: c.colors ?? [...new Set(faces.flatMap((f) => f.colors ?? []))],
    colorIdentity: c.color_identity,
    artCrop: images?.art_crop,
    image: images?.normal,
    // Split and adventure cards share one picture (top-level image_uris); only true double-faced cards have a second.
    backImage: c.image_uris ? undefined : faces[1]?.image_uris?.normal,
    artist: c.artist ?? front?.artist,
    priceUsd: c.prices.usd ? Number(c.prices.usd) : undefined,
    priceEur: c.prices.eur ? Number(c.prices.eur) : undefined,
    cardmarketUrl: c.purchase_uris?.cardmarket,
    legalities: c.legalities,
    power: c.power ?? front?.power,
    toughness: c.toughness ?? front?.toughness,
    loyalty: c.loyalty ?? front?.loyalty,
    v: CARD_VERSION,
    fetchedAt: Date.now(),
  };
}

export interface CollectionResult {
  found: Card[];
  notFound: string[];
}

/** Look up many cards by exact name, 75 per request (the API's batch limit). */
export async function fetchCardsByName(names: string[], onProgress?: (done: number, total: number) => void): Promise<CollectionResult> {
  const found: Card[] = [];
  const notFound: string[] = [];
  for (let i = 0; i < names.length; i += 75) {
    const chunk = names.slice(i, i + 75);
    onProgress?.(i, names.length);
    const res = await throttledFetch(`${API}/cards/collection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: chunk.map((name) => ({ name })) }),
    }, true);
    if (!res.ok) throw new Error(`Scryfall lookup failed (${res.status})`);
    const body = (await res.json()) as { data: ScryfallCard[]; not_found: { name: string }[] };
    found.push(...body.data.map(toCard));
    notFound.push(...body.not_found.map((n) => n.name));
  }
  return { found, notFound };
}

export async function autocomplete(query: string): Promise<string[]> {
  if (query.trim().length < 2) return [];
  const res = await throttledFetch(`${API}/cards/autocomplete?q=${encodeURIComponent(query)}`);
  if (!res.ok) return [];
  return ((await res.json()) as { data: string[] }).data;
}

/**
 * Full Scryfall search (https://scryfall.com/docs/syntax). Returns at most one
 * page of results; an empty list when nothing matches.
 */
export async function searchCards(query: string, order = 'edhrec'): Promise<Card[]> {
  const params = new URLSearchParams({ q: query, unique: 'cards', order });
  const res = await throttledFetch(`${API}/cards/search?${params}`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Scryfall search failed (${res.status})`);
  return ((await res.json()) as { data: ScryfallCard[] }).data.map(toCard);
}

export interface SearchPage {
  cards: Card[];
  total: number;
  /** URL of the next page, if there is one (Scryfall pages hold 175 cards). */
  next?: string;
}

export type SearchOrder = 'edhrec' | 'name' | 'cmc' | 'usd' | 'released' | 'rarity' | 'power';

/** One page of a Scryfall search; pass `next` from the previous page to continue. */
export async function searchPage(query: string, order: SearchOrder = 'edhrec', dir: 'auto' | 'asc' | 'desc' = 'auto', next?: string): Promise<SearchPage> {
  const url = next ?? `${API}/cards/search?${new URLSearchParams({ q: query, unique: 'cards', order, dir })}`;
  const res = await throttledFetch(url);
  if (res.status === 404) return { cards: [], total: 0 };
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { details?: string } | null;
    throw new Error(body?.details ?? `Scryfall search failed (${res.status})`);
  }
  const body = (await res.json()) as { data: ScryfallCard[]; total_cards: number; has_more: boolean; next_page?: string };
  return { cards: body.data.map(toCard), total: body.total_cards, next: body.has_more ? body.next_page : undefined };
}
