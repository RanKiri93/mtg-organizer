// Reads a collection exported from another app (ManaBox, Moxfield, Deckbox,
// Dragon Shield, Archidekt and the like), and works out what importing it
// would change. Columns are found by their headings, so the app a file came
// from doesn't matter.
import type { OwnedCard } from '../data/db';
import { parseDeck, tidyName, type DeckEntry } from './parseDeck';
import { cardKey, sameCardKey } from './scryfall';

/** Best first: TCGplayer's "Name" holds extras such as "(Borderless)" that its "Simple Name" leaves out. */
const NAME_HEADINGS = ['simple name', 'card name', 'name', 'card'];
const QUANTITY_HEADINGS = ['quantity', 'count', 'qty', 'total qty', 'amount'];

/** Splits delimited text into rows of cells. Quoted cells may hold delimiters, line breaks and doubled quotes. */
export function csvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (c === '"' && !cell.trim()) (cell = ''), (quoted = true);
    else if (c === delimiter) row.push(cell.trim()), (cell = '');
    else if (c === '\n') endRow();
    else cell += c;
  }
  endRow();
  return rows;
}

export interface CollectionFile {
  /** One entry per card, with the copies of every printing added up. */
  entries: DeckEntry[];
  /** Lines that couldn't be read. */
  unparsed: string[];
  /** Copies left out because ManaBox marks them as being on a list rather than in a binder. */
  onLists: number;
}

function merge(entries: DeckEntry[]): DeckEntry[] {
  const out = new Map<string, DeckEntry>();
  for (const e of entries) {
    const hit = out.get(sameCardKey(e.name));
    if (hit) hit.quantity += e.quantity;
    else out.set(sameCardKey(e.name), { ...e });
  }
  return [...out.values()];
}

/** Some printings name both sides alike ("Sol Ring // Sol Ring"). */
function cardName(raw: string): string {
  const name = tidyName(raw);
  const [front, back] = name.split(' // ');
  return front === back ? front : name;
}

/** A spreadsheet export with a heading row, or undefined when the text isn't one. */
export function readCsv(text: string): CollectionFile | undefined {
  // Dragon Shield (and Excel) put a "sep=," line before the headings.
  const body = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/^\s*"?sep=.?"?[^\n]*\n/i, '').trimStart();
  const firstLine = body.split('\n', 1)[0];
  for (const delimiter of [',', ';', '\t']) {
    const headings = (csvRows(firstLine, delimiter)[0] ?? []).map((h) => h.toLowerCase().replace(/[\s_]+/g, ' '));
    const column = (names: string[]) => names.map((n) => headings.indexOf(n)).find((i) => i >= 0) ?? -1;
    const nameAt = column(NAME_HEADINGS);
    const quantityAt = column(QUANTITY_HEADINGS);
    if (headings.length < 2 || nameAt < 0) continue;

    const rows = csvRows(body, delimiter).slice(1);
    const kindAt = headings.indexOf('binder type');
    const isList = (r: string[]) => kindAt >= 0 && r[kindAt]?.toLowerCase() === 'list';
    // Lists are mostly wish lists. Exporting only a list, though, means that list is wanted.
    const skipLists = rows.some((r) => !isList(r));

    const entries: DeckEntry[] = [];
    const unparsed: string[] = [];
    let onLists = 0;
    for (const r of rows) {
      const name = r[nameAt];
      const count = quantityAt < 0 ? '1' : (r[quantityAt] ?? '');
      if (!name || !/^\d+(\.0+)?$/.test(count)) {
        unparsed.push(r.filter(Boolean).join(delimiter));
        continue;
      }
      const quantity = Number(count);
      if (!quantity) continue;
      if (skipLists && isList(r)) onLists += quantity;
      else entries.push({ name: cardName(name), quantity });
    }
    return { entries: merge(entries), unparsed, onLists };
  }
  return undefined;
}

/** Any file or pasted text: a spreadsheet export, or plain "4 Lightning Bolt" lines. */
export function readCollection(text: string): CollectionFile {
  const csv = readCsv(text);
  if (csv) return csv;
  const { main, side, unparsed } = parseDeck(text);
  return { entries: merge([...main, ...side]), unparsed, onLists: 0 };
}

/** 'add' puts the copies on top of what's owned; 'match' makes the collection the same as the file. */
export type ImportMode = 'add' | 'match';

export interface OwnedChange {
  key: string;
  name: string;
  before: number;
  after: number;
}

/** Every collection row an import would add, change or remove. */
export function planImport(rows: OwnedCard[], entries: DeckEntry[], mode: ImportMode): OwnedChange[] {
  const bySameCard = new Map<string, OwnedCard[]>();
  for (const r of rows) bySameCard.set(sameCardKey(r.name), [...(bySameCard.get(sameCardKey(r.name)) ?? []), r]);

  const changes: OwnedChange[] = [];
  const kept = new Set<string>();
  for (const e of merge(entries)) {
    const same = bySameCard.get(sameCardKey(e.name)) ?? [];
    // An older collection can hold one card under two spellings; the exact one is used.
    const row = same.find((r) => r.key === cardKey(e.name)) ?? same[0];
    const before = row?.quantity ?? 0;
    const key = row?.key ?? cardKey(e.name);
    kept.add(key);
    changes.push({ key, name: row?.name ?? e.name, before, after: mode === 'add' ? before + e.quantity : e.quantity });
  }
  // Removals go first, where they'll be seen.
  const removed = mode === 'match' ? rows.filter((r) => !kept.has(r.key)).map((r) => ({ key: r.key, name: r.name, before: r.quantity, after: 0 })) : [];
  return [...removed, ...changes.filter((c) => c.before !== c.after)];
}

/** What to write to take an import back, leaving alone any copies added or removed since. */
export function planUndo(rows: OwnedCard[], done: OwnedChange[]): OwnedChange[] {
  const owned = new Map(rows.map((r) => [r.key, r.quantity]));
  return done
    .map((c) => {
      const before = owned.get(c.key) ?? 0;
      return { key: c.key, name: c.name, before, after: Math.max(0, before - (c.after - c.before)) };
    })
    .filter((c) => c.before !== c.after);
}
