// A backup file holds everything that is yours on this device: decks (with
// their notes, plans, history and matches), the collection, the wish list and
// deck chats. Card data is left out; it comes back from Scryfall.
//
// Restoring never throws away anything newer on this device: an item from the
// backup is brought back when it's missing here, or replaces the copy here only
// when the backup's copy was changed more recently.
import type { Deck, DeckChat, OwnedCard, WishItem } from '../data/db';

export const BACKUP_VERSION = 1;

export interface Backup {
  app: 'planeswalk';
  version: number;
  savedAt: number;
  decks: Deck[];
  collection: OwnedCard[];
  wishlist: WishItem[];
  chats: DeckChat[];
}

export type LocalData = Omit<Backup, 'app' | 'version' | 'savedAt'>;

export const makeBackup = (data: LocalData, savedAt = Date.now()): Backup => ({ app: 'planeswalk', version: BACKUP_VERSION, savedAt, ...data });

/** "planeswalk-backup-2026-12-19.json" */
export const backupFileName = (at: number) => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `planeswalk-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isEntryList = (x: unknown) => Array.isArray(x) && x.every((e) => isObject(e) && typeof e.name === 'string' && typeof e.quantity === 'number');
const isDeck = (x: unknown): x is Deck =>
  isObject(x) && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.format === 'string' && isEntryList(x.main) && isEntryList(x.side) && typeof x.updatedAt === 'number';
const isOwned = (x: unknown): x is OwnedCard => isObject(x) && typeof x.key === 'string' && typeof x.name === 'string' && typeof x.quantity === 'number' && x.quantity > 0;
const isWish = (x: unknown): x is WishItem =>
  isObject(x) && typeof x.key === 'string' && typeof x.name === 'string' && typeof x.quantity === 'number' && x.quantity > 0 && Array.isArray(x.decks) && typeof x.updatedAt === 'number';
const isChat = (x: unknown): x is DeckChat => isObject(x) && typeof x.deckId === 'string' && Array.isArray(x.messages) && typeof x.updatedAt === 'number';

/**
 * Reads a backup file's text. Throws with a message for the player when it
 * isn't one; items inside it that are damaged are left out rather than
 * failing the whole file.
 */
export function parseBackup(text: string): Backup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This isn't a Planeswalk backup file.");
  }
  if (!isObject(raw) || raw.app !== 'planeswalk' || typeof raw.version !== 'number') throw new Error("This isn't a Planeswalk backup file.");
  if (raw.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of the app. Update the app, then restore it.');
  const list = <T,>(x: unknown, ok: (y: unknown) => y is T): T[] => (Array.isArray(x) ? x.filter(ok) : []);
  return {
    app: 'planeswalk',
    version: raw.version,
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : 0,
    decks: list(raw.decks, isDeck),
    collection: list(raw.collection, isOwned),
    wishlist: list(raw.wishlist, isWish),
    chats: list(raw.chats, isChat),
  };
}

export interface RestorePart<T> {
  /** Not on this device: brought back. */
  add: T[];
  /** Older here than in the backup: replaced by the backup's copy. */
  update: T[];
  /** Already here, as new as the backup or newer: left alone. */
  keep: number;
}

export interface RestorePlan {
  decks: RestorePart<Deck>;
  collection: RestorePart<OwnedCard>;
  wishlist: RestorePart<WishItem>;
  chats: RestorePart<DeckChat>;
}

function part<T>(items: T[], local: T[], id: (x: T) => string, at: (x: T) => number, same: (a: T, b: T) => boolean): RestorePart<T> {
  const here = new Map(local.map((x) => [id(x), x]));
  const out: RestorePart<T> = { add: [], update: [], keep: 0 };
  // A file can repeat an id (edited by hand, say): the newest copy counts.
  const newest = new Map<string, T>();
  for (const x of items) if (!newest.has(id(x)) || at(x) > at(newest.get(id(x))!)) newest.set(id(x), x);
  for (const x of newest.values()) {
    const mine = here.get(id(x));
    if (!mine) out.add.push(x);
    else if (at(mine) < at(x) && !same(mine, x)) out.update.push(x);
    else out.keep++;
  }
  return out;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function planRestore(backup: Backup, local: LocalData): RestorePlan {
  return {
    decks: part(backup.decks, local.decks, (d) => d.id, (d) => d.updatedAt, sameJson),
    // Rows saved before sync existed have no time; they count as oldest.
    collection: part(backup.collection, local.collection, (c) => c.key, (c) => c.updatedAt ?? 0, (a, b) => a.quantity === b.quantity && a.name === b.name),
    wishlist: part(backup.wishlist, local.wishlist, (w) => w.key, (w) => w.updatedAt, sameJson),
    chats: part(backup.chats, local.chats, (c) => c.deckId, (c) => c.updatedAt, sameJson),
  };
}

export const changesIn = (p: RestorePart<unknown>) => p.add.length + p.update.length;
export const planIsEmpty = (plan: RestorePlan) => Object.values(plan).every((p) => changesIn(p) === 0);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a backup holds, for the player to check before restoring: "12 decks, 840 cards in your collection, 5 wish-list cards". */
export function describeBackup(b: Pick<Backup, 'decks' | 'collection' | 'wishlist'>): string {
  const cards = b.collection.reduce((n, c) => n + c.quantity, 0);
  const parts = [plural(b.decks.length, 'deck'), `${plural(cards, 'card')} in your collection`];
  if (b.wishlist.length) parts.push(plural(b.wishlist.length, 'wish-list card'));
  return parts.join(', ');
}

/** What restoring would change, one line per kind of thing it touches. */
export function describePlan(plan: RestorePlan): string[] {
  const lines: string[] = [];
  const line = (p: RestorePart<unknown>, what: string) => {
    const bits = [p.add.length && `${p.add.length} brought back`, p.update.length && `${p.update.length} updated to the backup's newer copy`].filter(Boolean);
    if (bits.length) lines.push(`${what}: ${bits.join(', ')}`);
  };
  line(plan.decks, 'Decks');
  line(plan.collection, 'Collection cards');
  line(plan.wishlist, 'Wish-list cards');
  line(plan.chats, 'Deck chats');
  return lines;
}
