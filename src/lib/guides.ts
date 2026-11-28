import type { SideboardGuide } from '../data/db';
import type { DeckEntry } from './parseDeck';

export interface StaleLine {
  kind: 'in' | 'out';
  name: string;
  wanted: number;
  /** Copies the deck still has in the pool this line draws from (sideboard for IN, main for OUT). */
  available: number;
}

/** Lines of a sideboard plan that ask for more copies than the deck now has. */
export function staleLines(guide: SideboardGuide, main: DeckEntry[], side: DeckEntry[]): StaleLine[] {
  const count = (pool: DeckEntry[], name: string) => pool.find((e) => e.name === name)?.quantity ?? 0;
  const check = (kind: 'in' | 'out', lines: DeckEntry[], pool: DeckEntry[]) =>
    lines.map((l) => ({ kind, name: l.name, wanted: l.quantity, available: count(pool, l.name) })).filter((l) => l.available < l.wanted);
  return [...check('in', guide.in, side), ...check('out', guide.out, main)];
}

/** Clamp every stale line to what's available, dropping lines that reach zero. */
export function fixGuide(guide: SideboardGuide, main: DeckEntry[], side: DeckEntry[]): SideboardGuide {
  const clamp = (lines: DeckEntry[], pool: DeckEntry[]) =>
    lines
      .map((l) => ({ ...l, quantity: Math.min(l.quantity, pool.find((e) => e.name === l.name)?.quantity ?? 0) }))
      .filter((l) => l.quantity > 0);
  return { ...guide, in: clamp(guide.in, side), out: clamp(guide.out, main) };
}
