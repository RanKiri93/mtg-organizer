import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { ensureCards } from '../repo';
import { CARD_VERSION, type Card } from '../../lib/scryfall';

const WEEK = 7 * 24 * 60 * 60 * 1000;

const cached = (name: string, fetchedAt: number): Card => ({
  key: name.toLowerCase(),
  id: name,
  oracleId: name,
  name,
  manaCost: '{R}',
  cmc: 1,
  typeLine: 'Instant',
  oracleText: '',
  colors: ['R'],
  colorIdentity: ['R'],
  legalities: { modern: 'legal' },
  priceUsd: 1,
  v: CARD_VERSION,
  fetchedAt,
});

const scryfallCard = (name: string) => ({
  id: name,
  name,
  cmc: 1,
  mana_cost: '{R}',
  type_line: 'Instant',
  oracle_text: '',
  colors: ['R'],
  color_identity: ['R'],
  legalities: { modern: 'banned' },
  prices: { usd: '2.50' },
});

const offline = () =>
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });

describe('ensureCards when Scryfall cannot be reached', () => {
  beforeEach(async () => {
    await db.cards.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps using cards cached more than a week ago', async () => {
    await db.cards.put(cached('Lightning Bolt', Date.now() - 2 * WEEK));
    offline();
    await expect(ensureCards(['Lightning Bolt'])).resolves.toEqual([]);
    expect((await db.cards.get('lightning bolt'))?.priceUsd).toBe(1);
  });

  it('still fails when a card was never fetched', async () => {
    await db.cards.put(cached('Lightning Bolt', Date.now() - 2 * WEEK));
    offline();
    await expect(ensureCards(['Lightning Bolt', 'Counterspell'])).rejects.toThrow('Failed to fetch');
  });

  it('fails the same way when Scryfall answers with an error for a new card', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    await expect(ensureCards(['Counterspell'])).rejects.toThrow('503');
  });

  it('refreshes old cards once Scryfall answers again', async () => {
    await db.cards.put(cached('Lightning Bolt', Date.now() - 2 * WEEK));
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [scryfallCard('Lightning Bolt')], not_found: [] })));
    await expect(ensureCards(['Lightning Bolt'])).resolves.toEqual([]);
    const card = await db.cards.get('lightning bolt');
    expect(card?.priceUsd).toBe(2.5);
    expect(card?.legalities.modern).toBe('banned');
  });

  it('refreshes sooner when asked for recent cards, so a new ban shows up', async () => {
    await db.cards.put(cached('Lightning Bolt', Date.now() - WEEK / 3));
    const fetched = vi.fn(async () => new Response(JSON.stringify({ data: [scryfallCard('Lightning Bolt')], not_found: [] })));
    vi.stubGlobal('fetch', fetched);
    await ensureCards(['Lightning Bolt']);
    expect(fetched).not.toHaveBeenCalled();
    await ensureCards(['Lightning Bolt'], undefined, WEEK / 7);
    expect((await db.cards.get('lightning bolt'))?.legalities.modern).toBe('banned');
  });
});
