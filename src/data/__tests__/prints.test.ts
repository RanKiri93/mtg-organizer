import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { ensureCheapestPrints } from '../prints';

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Answers searches from a price list and records which ids each one asked for. */
function fakeScryfall(prices: Record<string, string>) {
  const asked: string[][] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const q = new URL(url).searchParams.get('q')!;
    expect(q.length).toBeLessThanOrEqual(1000);
    const ids = [...q.matchAll(/oracleid:(\S+?)(?=[\s)])/g)].map((m) => m[1]);
    asked.push(ids);
    const data = ids.filter((id) => prices[id]).map((id) => ({ id: `print-${id}`, oracle_id: id, set_name: 'Theros', prices: { usd: prices[id] } }));
    return data.length ? new Response(JSON.stringify({ data })) : new Response('{}', { status: 404 });
  });
  return asked;
}

describe('ensureCheapestPrints', () => {
  beforeEach(() => db.prints.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('remembers prices, and that a card has none, for a week', async () => {
    const asked = fakeScryfall({ a: '7.24' });
    await ensureCheapestPrints(['a', 'b', 'a']);
    expect(await db.prints.get('a')).toMatchObject({ id: 'print-a', set: 'Theros', priceUsd: 7.24 });
    expect((await db.prints.get('b'))!.priceUsd).toBeUndefined();
    await ensureCheapestPrints(['a', 'b']);
    expect(asked).toEqual([['a', 'b']]);

    await db.prints.update('a', { fetchedAt: Date.now() - WEEK - 1 });
    await ensureCheapestPrints(['a', 'b']);
    expect(asked).toEqual([['a', 'b'], ['a']]);
  });

  it('asks once when two lookups overlap', async () => {
    const asked = fakeScryfall({ a: '1.00' });
    await Promise.all([ensureCheapestPrints(['a']), ensureCheapestPrints(['a'])]);
    expect(asked).toHaveLength(1);
  });

  it('splits a long list so every search fits Scryfall’s limit', async () => {
    const ids = Array.from({ length: 20 }, () => crypto.randomUUID());
    const asked = fakeScryfall(Object.fromEntries(ids.map((id) => [id, '1.00'])));
    await ensureCheapestPrints(ids);
    expect(asked.flat()).toEqual(ids);
    expect(await db.prints.count()).toBe(20);
  });

  it('keeps old prices when Scryfall is down, and works again afterwards', async () => {
    await db.prints.put({ oracleId: 'a', id: 'x', set: 'Theros', priceUsd: 5, fetchedAt: 0 });
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
    await expect(ensureCheapestPrints(['a'])).rejects.toThrow('503');
    expect((await db.prints.get('a'))!.priceUsd).toBe(5);
    fakeScryfall({ a: '4.00' });
    await ensureCheapestPrints(['a']);
    expect((await db.prints.get('a'))!.priceUsd).toBe(4);
  });
});
