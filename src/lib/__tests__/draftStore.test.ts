import { describe, expect, it } from 'vitest';
import { diffDeck, withoutEmpty } from '../deckDiff';
import { draftReducer, rebaseDraft, startDraft, type DraftState, type Lists } from '../draft';
import { KEPT_STEPS, loadDraft, storeDraft } from '../draftStore';

const saved: Lists = { main: [{ name: 'Bauble', quantity: 4 }, { name: 'Island', quantity: 3 }], side: [{ name: 'Fury', quantity: 2 }] };
const clean = (l: Lists) => ({ main: withoutEmpty(l.main), side: withoutEmpty(l.side) });
const swapped = () => draftReducer(startDraft(saved), { type: 'swap', out: { name: 'Bauble', board: 'main' }, in: { name: 'Otawara', board: 'main' } });

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('keeping unsaved edits', () => {
  it('brings them back per deck, with the note, swaps and undo', () => {
    const store = memory();
    const draft = swapped();
    expect(storeDraft('a', { draft, note: 'More lands', at: 5 }, store)).toBe(true);
    expect(loadDraft('a', store)).toEqual({ draft, note: 'More lands', at: 5 });
    expect(draftReducer(loadDraft('a', store)!.draft, { type: 'undo' }).lists).toEqual(saved);
    expect(loadDraft('b', store)).toBeUndefined();
    storeDraft('a', undefined, store);
    expect(loadDraft('a', store)).toBeUndefined();
  });

  it('keeps only the latest undo steps', () => {
    const store = memory();
    let draft: DraftState = startDraft(saved);
    for (let i = 0; i < KEPT_STEPS + 10; i++) draft = draftReducer(draft, { type: 'adjust', name: 'Island', board: 'main', delta: 1 });
    storeDraft('a', { draft, note: '', at: 1 }, store);
    const back = loadDraft('a', store)!.draft;
    expect(back.past).toHaveLength(KEPT_STEPS);
    expect(back.lists).toEqual(draft.lists);
    expect(back.base).toEqual(saved);
  });

  it('ignores what it cannot read, and says when storage is full', () => {
    const store = memory();
    for (const bad of ['{', 'null', '{"note":"","at":1}', '{"note":"","at":1,"draft":{"base":{},"lists":{},"swaps":[],"past":[]}}']) {
      store.setItem('deck-draft:a', bad);
      expect(loadDraft('a', store)).toBeUndefined();
    }
    const full = { ...store, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(storeDraft('a', { draft: swapped(), note: '', at: 1 }, full)).toBe(false);
  });
});

describe('edits to a deck that was saved elsewhere meanwhile', () => {
  it('stay the same draft while the saved lists are the same', () => {
    const draft = swapped();
    expect(rebaseDraft(draft, { main: [...saved.main], side: [...saved.side] })).toBe(draft);
  });

  it('move onto the new lists without undoing what came in', () => {
    const synced: Lists = { main: [{ name: 'Bauble', quantity: 4 }, { name: 'Island', quantity: 2 }, { name: 'Consider', quantity: 1 }], side: [] };
    const next = rebaseDraft(swapped(), synced)!;
    expect(diffDeck(synced, clean(next.lists))).toEqual([
      { name: 'Bauble', board: 'main', delta: -1 },
      { name: 'Otawara', board: 'main', delta: 1 },
    ]);
    expect(next.base).toEqual(synced);
    expect(next.swaps).toHaveLength(1);
    expect(rebaseDraft(next, synced)).toBe(next);
    expect(draftReducer(next, { type: 'undo' }).lists).toEqual(synced);
  });

  it('are done once the deck holds them, so they are not applied twice', () => {
    const draft = swapped();
    expect(rebaseDraft(draft, clean(draft.lists))).toBeNull();
  });

  it('are done when nothing is left to do: the card they cut is already gone', () => {
    const draft = draftReducer(startDraft(saved), { type: 'adjust', name: 'Fury', board: 'side', delta: -1 });
    expect(rebaseDraft(draft, { main: [...saved.main, { name: 'Consider', quantity: 1 }], side: [] })).toBeNull();
  });
});
