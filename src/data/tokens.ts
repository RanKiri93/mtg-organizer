// The tokens a deck's cards make, kept on this device so playtesting works offline.
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo } from 'react';
import { db } from './db';
import { CARD_VERSION, fetchCardsById } from '../lib/scryfall';
import { deckTokens, tokenIdsOf, type DeckToken } from '../lib/tokens';
import type { ResolvedEntry } from '../lib/stats';

/** Looks up the tokens not on this device yet. Their cards don't change, so they're never refreshed. */
export async function ensureTokens(ids: string[]): Promise<void> {
  const known = await db.tokens.bulkGet(ids);
  const wanted = ids.filter((_, i) => known[i]?.v !== CARD_VERSION);
  if (wanted.length) await db.tokens.bulkPut(await fetchCardsById(wanted));
}

/** The tokens these cards make; empty until they're looked up. */
export function useDeckTokens(entries: ResolvedEntry[] | undefined): DeckToken[] {
  const key = tokenIdsOf(entries ?? []).join(' ');
  const ids = useMemo(() => (key ? key.split(' ') : []), [key]);
  useEffect(() => {
    // Only an extra: when Scryfall can't be reached, tokens can still be typed in.
    if (ids.length) ensureTokens(ids).catch(() => {});
  }, [ids]);
  const rows = useLiveQuery(() => db.tokens.bulkGet(ids), [ids]);
  return useMemo(() => deckTokens(entries ?? [], new Map((rows ?? []).flatMap((c) => (c ? [[c.id, c] as const] : [])))), [entries, rows]);
}
