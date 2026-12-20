// The cheapest printing of cards you mean to buy, kept on this device and
// looked up again after a week, like the card cache.
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo } from 'react';
import { db } from './db';
import { fetchCheapestPrints, type CheapestPrint } from '../lib/scryfall';
import type { ResolvedEntry } from '../lib/stats';

const TTL_MS = 7 * 24 * 60 * 60 * 1000;

let queue: Promise<unknown> = Promise.resolve();

/**
 * Looks up the cards whose cheapest printing isn't known or is over a week
 * old. One call at a time, so a list that changes meanwhile doesn't ask for
 * the same cards twice.
 */
export function ensureCheapestPrints(oracleIds: string[]): Promise<void> {
  const run = queue.then(async () => {
    const ids = [...new Set(oracleIds)];
    const known = await db.prints.bulkGet(ids);
    const stale = ids.filter((_, i) => !known[i] || Date.now() - known[i]!.fetchedAt > TTL_MS);
    if (stale.length) await db.prints.bulkPut(await fetchCheapestPrints(stale));
  });
  queue = run.catch(() => {});
  return run;
}

/** Cheapest printings by oracle id; cards not looked up yet are missing. */
export function useCheapestPrints(entries: ResolvedEntry[] | undefined): Map<string, CheapestPrint> {
  const key = [...new Set((entries ?? []).flatMap((e) => (e.card ? [e.card.oracleId] : [])))].sort().join(' ');
  const ids = useMemo(() => (key ? key.split(' ') : []), [key]);
  useEffect(() => {
    // Only an extra: when Scryfall can't be reached, the list just shows what's known.
    if (ids.length) ensureCheapestPrints(ids).catch(() => {});
  }, [ids]);
  const rows = useLiveQuery(() => db.prints.bulkGet(ids), [ids]);
  return useMemo(() => new Map((rows ?? []).flatMap((r) => (r ? [[r.oracleId, r] as const] : []))), [rows]);
}
