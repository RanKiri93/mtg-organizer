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
  /** Scryfall ids of the tokens and emblems this card makes; missing when it makes none. */
  tokenIds?: string[];
  /** Shape version of this cached record; older records are refetched. */
  v?: number;
  fetchedAt: number;
}

/** Bump when Card gains fields, so cached cards get refetched. */
export const CARD_VERSION = 5;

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
  set_name?: string;
  oracle_id?: string;
  cmc: number;
  color_identity: string[];
  card_faces?: ScryfallFace[];
  legalities: Record<string, string>;
  prices: { usd?: string | null; eur?: string | null };
  purchase_uris?: { cardmarket?: string };
  /** Cards this one goes with: the tokens it makes, meld partners, and itself. */
  all_parts?: { id: string; component: string; type_line: string }[];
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
 * Lower case, without what a keyboard or another site may leave out or write
 * differently: accents, apostrophes and hyphens. Commas stay, since a few real
 * cards differ by nothing else ("Lava Axe" and "Lava, Axe").
 */
export function plainName(name: string): string {
  const lower = cardKey(name);
  if (/^[a-z0-9, ]*$/.test(lower)) return lower.replace(/ +/g, ' ');
  const plain = lower
    .normalize('NFD')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ø/g, 'o')
    .replace(/[-‐‑–/\s]+/g, ' ')
    .replace(/[^\p{L}\p{N}, ]/gu, '')
    .trim();
  // "_____" is a real card.
  return plain || lower;
}

/**
 * One key for a card however its name is written. Two-part cards go by their
 * full name on Scryfall ("Sink into Stupor // Soporific Springs") but by the
 * front alone in most exported lists, and many lists drop accents ("Lorien
 * Revealed"), so names are compared with this key. Only for comparing: what
 * is stored goes by cardKey.
 */
export const sameCardKey = (name: string) => plainName(name.split(' // ')[0]);
export const sameCard = (a: string, b: string) => sameCardKey(a) === sameCardKey(b);

/** A card's line in a list: the one spelled the same if there is one (older decks can hold both spellings), else any spelling. */
export const findCard = <T extends { name: string }>(list: T[], name: string) => list.find((e) => e.name === name) ?? list.find((e) => sameCard(e.name, name));

function toCard(c: ScryfallCard): Card {
  // Scryfall files emblems under "combo_piece", with helper cards nobody puts on the table.
  const makes = (c.all_parts ?? []).filter((p) => p.id !== c.id && (p.component === 'token' || p.type_line.startsWith('Emblem')));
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
    ...(makes.length > 0 && { tokenIds: makes.map((p) => p.id) }),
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

/** Looks up exact printings by Scryfall id. Ids Scryfall doesn't know are left out. */
export async function fetchCardsById(ids: string[]): Promise<Card[]> {
  const found: Card[] = [];
  for (let i = 0; i < ids.length; i += 75) {
    const res = await throttledFetch(`${API}/cards/collection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: ids.slice(i, i + 75).map((id) => ({ id })) }),
    }, true);
    if (!res.ok) throw new Error(`Scryfall lookup failed (${res.status})`);
    found.push(...((await res.json()) as { data: ScryfallCard[] }).data.map(toCard));
  }
  return found;
}

/** The printing of a card that costs least, in dollars. */
export interface CheapestPrint {
  oracleId: string;
  /** This printing's id, set and price; missing when Scryfall has no price for any printing. */
  id?: string;
  set?: string;
  priceUsd?: number;
  /** This printing's page on Cardmarket. */
  cardmarketUrl?: string;
  fetchedAt: number;
}

/** Scryfall takes a search of up to 1,000 characters, and each card needs about 50. */
const PRINTS_PER_SEARCH = 15;
/**
 * Only copies you could play: gold-bordered championship decks, Collectors'
 * Edition and the 30th Anniversary cards are often far cheaper, but aren't
 * allowed at a tournament.
 */
const PLAYABLE = 'game:paper usd>0 -st:memorabilia -border:gold -is:oversized';

/** Looks up the cheapest printing of each card by oracle id. Every id gets an answer, also when no printing has a price. */
export async function fetchCheapestPrints(oracleIds: string[]): Promise<CheapestPrint[]> {
  const out: CheapestPrint[] = [];
  for (let i = 0; i < oracleIds.length; i += PRINTS_PER_SEARCH) {
    const ids = oracleIds.slice(i, i + PRINTS_PER_SEARCH);
    const q = `(${ids.map((id) => `oracleid:${id}`).join(' or ')}) ${PLAYABLE} prefer:usd-low`;
    const res = await throttledFetch(`${API}/cards/search?${new URLSearchParams({ q, unique: 'cards' })}`, undefined, true);
    // Scryfall answers 404 when nothing matches: none of these has a price.
    if (!res.ok && res.status !== 404) throw new Error(`Scryfall search failed (${res.status})`);
    const found = res.ok ? ((await res.json()) as { data: ScryfallCard[] }).data : [];
    const byId = new Map(found.map((c) => [c.oracle_id, c]));
    for (const oracleId of ids) {
      const c = byId.get(oracleId);
      const usd = Number(c?.prices.usd);
      out.push({
        oracleId,
        ...(c && usd > 0 && { id: c.id, set: c.set_name, priceUsd: usd, cardmarketUrl: c.purchase_uris?.cardmarket }),
        fetchedAt: Date.now(),
      });
    }
  }
  return out;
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

/** Edits (insert, delete, change, swap two neighbours) to turn one name into the other, ignoring case. */
export function nameDistance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const d = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[x.length][y.length];
}

/**
 * Up to three real card names a misspelled one may mean, closest first
 * ("Lightning Blot" → Lightning Blow, Lightning Bolt). Two-part cards are
 * written in full only if the misspelled name was ("Fire // Icee" → "Fire // Ice").
 */
export async function closestNames(name: string): Promise<string[]> {
  const wanted = name.replace(/\s+/g, ' ').trim();
  const twoPart = wanted.includes('//');
  const words = wanted.split(' ');
  const candidates: string[] = [];

  // Scryfall's fuzzy match finds one card, or none when the name is close to several.
  const fuzzy = await throttledFetch(`${API}/cards/named?${new URLSearchParams({ fuzzy: wanted })}`);
  if (fuzzy.ok) candidates.push(((await fuzzy.json()) as { name: string }).name);
  else if (fuzzy.status !== 404) throw new Error(`Scryfall lookup failed (${fuzzy.status})`);
  // Names that start the same way: the name as typed, then cut short of where a slip is likely
  // (the last word down to its first letter, or a one-word name to its first half).
  candidates.push(...(await autocomplete(wanted)));
  const start = words.length > 1 ? [...words.slice(0, -1), words[words.length - 1][0]].join(' ') : wanted.slice(0, Math.max(3, Math.ceil(wanted.length / 2)));
  if (start !== wanted) candidates.push(...(await autocomplete(start)));

  const limit = Math.max(2, Math.ceil(wanted.length / 3));
  const scored = new Map<string, number>();
  for (const full of candidates) {
    const written = twoPart ? full : full.split(' // ')[0];
    if (written.toLowerCase() === wanted.toLowerCase()) continue;
    const distance = nameDistance(twoPart ? full : written, wanted);
    if (distance <= limit && !scored.has(written)) scored.set(written, distance);
  }
  // Sorting is stable, so on a tie Scryfall's own fuzzy pick stays first.
  return [...scored].sort((a, b) => a[1] - b[1]).slice(0, 3).map(([n]) => n);
}
