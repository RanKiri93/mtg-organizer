// Bringing two copies of one deck together when both were changed, on two
// devices, since they last met. Each note, sideboard plan and match result is
// settled on its own, so a match logged on an offline phone and a plan written
// on the computer both survive. The card list is settled as a whole (mixing two
// edits could leave 62 cards): the newest list wins, and the other edit stays
// in the deck's history, where it can be brought back.
//
// Both devices work the answer out for themselves, so it must not depend on
// which copy is "mine": mergeDecks(a, b) and mergeDecks(b, a) agree.
import type { Deck, DeckRevision } from '../data/db';

type Edited = Record<string, number>;

/** Handled by rules of their own; every other field is one value with one edit time. */
const SPECIAL = new Set(['id', 'createdAt', 'updatedAt', 'edited', 'main', 'side', 'history', 'matches', 'sideboardGuides']);
/** Lists whose items are settled one by one, with the prefix their edit times are kept under. */
const ITEMS = [
  ['matches', 'match:'],
  ['sideboardGuides', 'guide:'],
] as const;

/** A value as text, with keys in order and unset ones left out: the cloud returns keys in its own order. */
const text = (x: unknown): string =>
  JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).filter(([, y]) => y !== undefined).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0)))
      : v,
  ) ?? '';
const same = (a: unknown, b: unknown) => text(a) === text(b);
export const sameDeck = (a: Deck, b: Deck) => same(a, b);

const value = (d: Deck, field: string) => (d as unknown as Record<string, unknown>)[field];
const fields = (a: Deck, b: Deck) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !SPECIAL.has(k));
const byId = (items: readonly { id: string }[] | undefined) => new Map((items ?? []).map((x) => [x.id, x]));

/**
 * The edit times for `next`, given the deck it was changed from. A removed
 * match or plan keeps its time, so a copy that still has it doesn't bring it back.
 */
export function editTimes(prev: Deck, next: Deck, now: number): Edited {
  const edited: Edited = { ...prev.edited };
  // Always later than the edit it replaces, even if another device's clock runs ahead.
  const touch = (key: string) => (edited[key] = Math.max(now, (edited[key] ?? 0) + 1));
  for (const f of fields(prev, next)) if (!same(value(prev, f), value(next, f))) touch(f);
  for (const [list, prefix] of ITEMS) {
    const before = byId(prev[list]);
    const after = byId(next[list]);
    for (const id of new Set([...before.keys(), ...after.keys()])) if (!same(before.get(id), after.get(id))) touch(prefix + id);
  }
  return edited;
}

/** When the card list last changed. */
const listTime = (d: Deck) => Math.max(0, ...(d.history ?? []).filter((r) => r.changes.length).map((r) => r.at));

const UNDO = 'set-aside:';
const SET_ASIDE = 'Set aside: a newer list was saved on another device. Undo this to bring the change back.';

/**
 * The winning list's history plus the other copy's own changes, each followed
 * by an entry taking it out again, so that replaying the history still ends at
 * the winning list.
 */
function mergeHistory(winner: Deck, other: Deck): DeckRevision[] | undefined {
  const known = byId(winner.history);
  const missing = (other.history ?? []).filter((r) => !known.has(r.id));
  if (!missing.length) return winner.history;
  const there = byId(other.history);
  const undos = missing
    .filter((r) => r.changes.length && !r.id.startsWith(UNDO) && !there.has(UNDO + r.id) && !known.has(UNDO + r.id))
    .map((r): DeckRevision => ({ id: UNDO + r.id, at: r.at, note: SET_ASIDE, changes: r.changes.map((c) => ({ ...c, delta: -c.delta })) }));
  // An undo shares its change's time and sorts right after it.
  const order = (r: DeckRevision) => (r.id.startsWith(UNDO) ? `${r.id.slice(UNDO.length)}~` : r.id);
  return [...(winner.history ?? []), ...missing, ...undos].sort((a, b) => a.at - b.at || (order(a) < order(b) ? -1 : 1));
}

/** One deck holding the latest of everything in two copies of it. Returns one of the copies when that one already does. */
export function mergeDecks(a: Deck, b: Deck): Deck {
  // Settles whatever has no edit times of its own: decks last changed by an older version of the app.
  const [newer, older] = a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && text(a) >= text(b)) ? [a, b] : [b, a];
  const time = (d: Deck, key: string) => d.edited?.[key] ?? 0;
  const latest = (key: string) => (time(older, key) > time(newer, key) ? older : newer);

  const out: Record<string, unknown> = { id: newer.id, createdAt: newer.createdAt };
  for (const f of fields(newer, older)) {
    const v = value(latest(f), f);
    if (v !== undefined) out[f] = v;
  }

  for (const [list, prefix] of ITEMS) {
    const x = byId(newer[list]);
    const y = byId(older[list]);
    const merged = [...new Set([...x.keys(), ...y.keys()])].flatMap((id) => {
      const key = prefix + id;
      // Missing from one copy with nothing to say it was deleted there: keep it.
      const item = time(newer, key) === time(older, key) ? (x.get(id) ?? y.get(id)) : byId(latest(key)[list]).get(id);
      return item ? [item] : [];
    });
    if (newer[list] || older[list]) out[list] = merged;
  }

  const [lists, otherLists] = listTime(older) > listTime(newer) ? [older, newer] : [newer, older];
  out.main = lists.main;
  out.side = lists.side;
  const history = mergeHistory(lists, otherLists);
  if (history) out.history = history;

  if (newer.edited || older.edited) {
    const edited: Edited = { ...older.edited };
    for (const [k, t] of Object.entries(newer.edited ?? {})) edited[k] = Math.max(t, edited[k] ?? 0);
    out.edited = edited;
  }

  if (same({ ...out, updatedAt: newer.updatedAt }, newer)) return newer;
  // Later than both, so a device still on an older version of the app takes it too.
  return { ...out, updatedAt: newer.updatedAt + 1 } as unknown as Deck;
}
