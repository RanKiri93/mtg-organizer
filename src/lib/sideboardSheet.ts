// Every sideboard plan of a deck side by side: one row per card, one column per matchup.
import type { SideboardGuide } from '../data/db';
import { staleLines } from './guides';
import type { DeckEntry } from './parseDeck';
import { sameCardKey } from './scryfall';

export interface SheetRow {
  name: string;
  /** Copies in the pool the row draws from (sideboard or main deck); 0 when the deck no longer has the card. */
  available: number;
  /** Copies swapped in each matchup, in column order. */
  counts: number[];
}

export interface SheetColumn {
  id: string;
  opponent: string;
  notes: string;
  in: number;
  out: number;
  /** The plan asks for more copies than the deck now has. */
  stale: boolean;
}

export interface SideboardSheet {
  columns: SheetColumn[];
  /** Every sideboard card, also those no plan uses. */
  in: SheetRow[];
  /** Only the main-deck cards some plan takes out. */
  out: SheetRow[];
}

const sum = (lines: DeckEntry[]) => lines.reduce((n, l) => n + l.quantity, 0);

/** Cards in deck order, then any the plans name that the deck no longer has. */
function rows(pool: DeckEntry[], plans: DeckEntry[][]): SheetRow[] {
  const byCard = new Map<string, SheetRow>();
  const row = (name: string) => {
    const key = sameCardKey(name);
    const hit = byCard.get(key) ?? { name, available: 0, counts: plans.map(() => 0) };
    byCard.set(key, hit);
    return hit;
  };
  for (const e of pool) if (e.quantity > 0) row(e.name).available += e.quantity;
  plans.forEach((lines, i) => {
    for (const l of lines) if (l.quantity > 0) row(l.name).counts[i] += l.quantity;
  });
  return [...byCard.values()];
}

export function sideboardSheet(guides: SideboardGuide[], main: DeckEntry[], side: DeckEntry[]): SideboardSheet {
  return {
    columns: guides.map((g) => ({
      id: g.id,
      opponent: g.opponent,
      notes: g.notes.trim(),
      in: sum(g.in),
      out: sum(g.out),
      stale: staleLines(g, main, side).length > 0,
    })),
    in: rows(side, guides.map((g) => g.in)),
    out: rows(main, guides.map((g) => g.out)).filter((r) => r.counts.some((n) => n > 0)),
  };
}

/** Splits matchups over several tables, so a long list still fits the width of a page. */
export function splitColumns(count: number, perTable: number): number[][] {
  const tables = Math.ceil(count / perTable);
  // Even tables (6 + 6) rather than a full one and a leftover (10 + 2).
  const size = Math.ceil(count / Math.max(1, tables));
  const all = Array.from({ length: count }, (_, i) => i);
  return Array.from({ length: tables }, (_, t) => all.slice(t * size, (t + 1) * size));
}
