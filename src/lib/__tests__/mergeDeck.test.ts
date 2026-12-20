import { describe, expect, it } from 'vitest';
import type { Deck, DeckRevision, MatchResult, SideboardGuide } from '../../data/db';
import { adjust, diffDeck, withoutEmpty } from '../deckDiff';
import { editTimes, mergeDecks } from '../mergeDeck';

const match = (id: string, note = ''): MatchResult => ({ id, at: 1, opponent: 'Tron', won: 2, lost: 0, note });
const guide = (id: string, notes = ''): SideboardGuide => ({ id, opponent: id, in: [], out: [], notes });
const base: Deck = {
  id: 'd', name: 'Burn', format: 'modern', archetype: '', description: '', gamePlan: '', mulligan: '',
  main: [{ name: 'Lightning Bolt', quantity: 4 }, { name: 'Mountain', quantity: 56 }], side: [],
  sideboardGuides: [guide('g1')], matches: [match('m1')],
  history: [{ id: 'r0', at: 10, note: 'Deck created', changes: [] }], createdAt: 10, updatedAt: 10,
};

/** The deck after a change at a time, as the app saves it. */
const edit = (d: Deck, at: number, changes: Partial<Deck>): Deck => {
  const next = { ...d, ...changes };
  return { ...next, edited: editTimes(d, next, at), updatedAt: at };
};
const swap = (d: Deck, at: number, id: string, out: string, into: string): Deck => {
  const main = withoutEmpty(adjust(adjust(d.main, out, -1), into, 1));
  const r: DeckRevision = { id, at, note: id, changes: diffDeck(d, { main, side: d.side }) };
  return edit(d, at, { main, history: [...d.history!, r] });
};
/** Merges both ways round and checks the two devices agree, and that merging again changes nothing. */
const merge = (a: Deck, b: Deck): Deck => {
  const m = mergeDecks(a, b);
  expect(mergeDecks(b, a)).toEqual(m);
  expect(mergeDecks(m, a)).toEqual(m);
  expect(mergeDecks(b, m)).toEqual(m);
  return m;
};
const ids = (xs: { id: string }[] | undefined) => (xs ?? []).map((x) => x.id).sort();

describe('mergeDecks', () => {
  it('takes the newer copy when only one side changed', () => {
    const next = edit(base, 20, { gamePlan: 'Go face' });
    expect(merge(base, next)).toBe(next);
  });

  it('keeps a match logged on one device and notes and plans written on the other', () => {
    const phone = edit(base, 20, { matches: [...base.matches!, match('m2')] });
    const desktop = edit(base, 30, { gamePlan: 'Go face', sideboardGuides: [...base.sideboardGuides, guide('g2')] });
    const m = merge(phone, desktop);
    expect(ids(m.matches)).toEqual(['m1', 'm2']);
    expect(ids(m.sideboardGuides)).toEqual(['g1', 'g2']);
    expect(m.gamePlan).toBe('Go face');
    expect(m.updatedAt).toBeGreaterThan(30);
  });

  it('lets the latest edit of the same thing win, whichever deck was touched last', () => {
    const a = edit(edit(base, 20, { gamePlan: 'old' }), 50, { mulligan: 'Keep one-landers' });
    const b = edit(base, 30, { gamePlan: 'new' });
    const m = merge(a, b);
    expect(m.gamePlan).toBe('new');
    expect(m.mulligan).toBe('Keep one-landers');
  });

  it("doesn't bring back what was deleted, unless it was edited after", () => {
    const deleted = edit(base, 20, { matches: [], sideboardGuides: [] });
    const other = edit(base, 30, { gamePlan: 'x' });
    expect(merge(deleted, other).matches).toEqual([]);
    expect(merge(deleted, other).sideboardGuides).toEqual([]);
    const edited = edit(base, 30, { matches: [match('m1', 'close')] });
    expect(merge(deleted, edited).matches).toEqual([match('m1', 'close')]);
  });

  it('removes a cleared field', () => {
    const building = { ...base, status: 'building' as const };
    const done = edit(building, 20, { status: undefined });
    expect(merge(done, edit(building, 30, { gamePlan: 'x' })).status).toBeUndefined();
  });

  it('keeps the newest list whole and the other edit in the history', () => {
    const a = swap(base, 20, 'a1', 'Mountain', 'Skewer the Critics');
    const b = swap(base, 30, 'b1', 'Mountain', 'Searing Blaze');
    const m = merge(edit(a, 40, { gamePlan: 'x' }), b);
    expect(m.main).toEqual(b.main);
    expect(m.gamePlan).toBe('x');
    expect(m.history!.map((r) => r.id)).toEqual(['r0', 'a1', 'set-aside:a1', 'b1']);
    // Undoing everything still leads back to the deck as it was made.
    let main = m.main;
    for (const r of [...m.history!].reverse()) for (const c of r.changes) main = adjust(main, c.name, -c.delta);
    expect(diffDeck({ main, side: [] }, base)).toEqual([]);
    // A third device with another edit, older still, joins in without doubling anything.
    const c = swap(base, 15, 'c1', 'Mountain', 'Lava Spike');
    expect(merge(m, c).history!.map((r) => r.id)).toEqual(['r0', 'c1', 'set-aside:c1', 'a1', 'set-aside:a1', 'b1']);
    expect(merge(m, c).main).toEqual(b.main);
  });

  it("doesn't let an old list win because a match was logged with it later", () => {
    const desktop = swap(base, 20, 'a1', 'Mountain', 'Skewer the Critics');
    const phone = edit(base, 30, { matches: [...base.matches!, match('m2')] });
    const m = merge(desktop, phone);
    expect(m.main).toEqual(desktop.main);
    expect(ids(m.matches)).toEqual(['m1', 'm2']);
    expect(ids(m.history)).toEqual(['a1', 'r0']);
  });

  it('loses no matches between decks saved before edit times existed', () => {
    const m = merge({ ...base, matches: [match('m1'), match('m2')], updatedAt: 20 }, { ...base, matches: undefined, name: 'Red', updatedAt: 30 });
    expect(m.name).toBe('Red');
    expect(ids(m.matches)).toEqual(['m1', 'm2']);
  });

  it('treats the same deck with its keys in another order as the same', () => {
    const shuffled = Object.fromEntries(Object.entries(base).reverse()) as unknown as Deck;
    expect(mergeDecks(base, shuffled).updatedAt).toBe(base.updatedAt);
  });
});
