import { describe, expect, it } from 'vitest';
import type { Lists } from '../draft';
import { followSaved, forgetForms, isChanged, loadForm, mergeTypedList, storeForm } from '../formStore';

interface Form {
  name: string;
  list: string;
}
const readable = (x: unknown): x is Form => typeof (x as Form)?.name === 'string' && typeof (x as Form)?.list === 'string';
const base: Form = { name: 'Murktide', list: '4 Bauble' };

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('keeping unsaved forms', () => {
  const kept = { form: { ...base, list: '4 Bauble\n3 Isl' }, base, at: 5 };

  it('brings back each form of each deck, and forgets them one by one or with the deck', () => {
    const store = memory();
    storeForm('a', 'list', kept, store);
    storeForm('a', 'guide:new', { ...kept, at: 6 }, store);
    expect(loadForm('a', 'list', readable, store)).toEqual(kept);
    expect(loadForm('b', 'list', readable, store)).toBeUndefined();
    storeForm('a', 'list', undefined, store);
    expect(loadForm('a', 'list', readable, store)).toBeUndefined();
    expect(loadForm('a', 'guide:new', readable, store)?.at).toBe(6);
    forgetForms('a', store);
    expect(store.getItem('deck-forms:a')).toBeNull();
  });

  it('ignores what it cannot read, and carries on when storage is full', () => {
    const store = memory();
    for (const bad of ['{', 'null', '[]', '{"list":{"at":1}}', '{"list":{"at":1,"form":{"name":1},"base":{}}}']) {
      store.setItem('deck-forms:a', bad);
      expect(loadForm('a', 'list', readable, store)).toBeUndefined();
    }
    const full = { ...store, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(() => storeForm('a', 'list', kept, full)).not.toThrow();
  });
});

describe('a form whose saved values change while it is open', () => {
  it('keeps what was typed and follows the rest', () => {
    const typed = { form: { ...base, list: '4 Bauble\n3 Isl' }, base };
    const next = followSaved(typed, { name: 'Izzet Murktide', list: '3 Bauble' });
    expect(next).toEqual({ form: { name: 'Izzet Murktide', list: '4 Bauble\n3 Isl' }, base: { name: 'Izzet Murktide', list: '4 Bauble' } });
  });

  it('is the same object when nothing changed, and clean once the typed values are saved', () => {
    const typed = { form: { ...base, name: 'New name' }, base };
    expect(followSaved(typed, { ...base })).toBe(typed);
    expect(isChanged(typed)).toBe(true);
    expect(isChanged(followSaved(typed, { ...base, name: 'New name' }))).toBe(false);
  });
});

describe('saving a typed list', () => {
  const was: Lists = { main: [{ name: 'Bauble', quantity: 4 }, { name: 'Island', quantity: 3 }], side: [] };
  const typed: Lists = { main: [{ name: 'Island', quantity: 3 }, { name: 'Bauble', quantity: 3 }], side: [] };

  it('is the list as typed when the deck is as it was', () => {
    expect(mergeTypedList(was, typed, { ...was })).toBe(typed);
  });

  it('keeps what was added elsewhere meanwhile', () => {
    const now: Lists = { main: [...was.main, { name: 'Consider', quantity: 2 }], side: [{ name: 'Fury', quantity: 1 }] };
    expect(mergeTypedList(was, typed, now)).toEqual({
      main: [{ name: 'Bauble', quantity: 3 }, { name: 'Island', quantity: 3 }, { name: 'Consider', quantity: 2 }],
      side: [{ name: 'Fury', quantity: 1 }],
    });
  });

  it('is the saved deck when it already holds the edit', () => {
    const now: Lists = { main: [{ name: 'Bauble', quantity: 3 }, { name: 'Island', quantity: 3 }], side: [] };
    expect(mergeTypedList(was, typed, now)).toBe(now);
  });
});
