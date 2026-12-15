import type { SideboardGuide } from '../data/db';
import type { DeckEntry } from './parseDeck';
import { findCard } from './scryfall';

export interface StaleLine {
  kind: 'in' | 'out';
  name: string;
  wanted: number;
  /** Copies the deck still has in the pool this line draws from (sideboard for IN, main for OUT). */
  available: number;
}

/** Lines of a sideboard plan that ask for more copies than the deck now has. */
export function staleLines(guide: SideboardGuide, main: DeckEntry[], side: DeckEntry[]): StaleLine[] {
  const count = (pool: DeckEntry[], name: string) => findCard(pool, name)?.quantity ?? 0;
  const check = (kind: 'in' | 'out', lines: DeckEntry[], pool: DeckEntry[]) =>
    lines.map((l) => ({ kind, name: l.name, wanted: l.quantity, available: count(pool, l.name) })).filter((l) => l.available < l.wanted);
  return [...check('in', guide.in, side), ...check('out', guide.out, main)];
}

/** Clamp every stale line to what's available, dropping lines that reach zero. */
export function fixGuide(guide: SideboardGuide, main: DeckEntry[], side: DeckEntry[]): SideboardGuide {
  const clamp = (lines: DeckEntry[], pool: DeckEntry[]) =>
    lines
      .map((l) => ({ ...l, quantity: Math.min(l.quantity, findCard(pool, l.name)?.quantity ?? 0) }))
      .filter((l) => l.quantity > 0);
  return { ...guide, in: clamp(guide.in, side), out: clamp(guide.out, main) };
}

/** Plans that actually swap something, so there's a different deck to try. */
export const playableGuides = (guides: SideboardGuide[]) => guides.filter((g) => [...g.in, ...g.out].some((l) => l.quantity > 0));

/** The main deck after sideboarding with a plan. Lines asking for more copies than the deck has use what's there. */
export function afterSideboarding<T extends DeckEntry>(main: T[], side: T[], guide: SideboardGuide): T[] {
  const plan = fixGuide(guide, main, side);
  const next = new Map(main.map((e) => [e.name, e]));
  const add = (from: T, delta: number) => {
    const now = findCard([...next.values()], from.name);
    next.set(now?.name ?? from.name, { ...(now ?? from), quantity: (now?.quantity ?? 0) + delta });
  };
  for (const l of plan.out) add(findCard(main, l.name)!, -l.quantity);
  for (const l of plan.in) add(findCard(side, l.name)!, l.quantity);
  return [...next.values()].filter((e) => e.quantity > 0);
}
