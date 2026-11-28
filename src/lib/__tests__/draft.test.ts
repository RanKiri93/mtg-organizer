import { describe, expect, it } from 'vitest';
import { draftReducer, pairChanges, startDraft } from '../draft';
import { diffDeck, withoutEmpty } from '../deckDiff';

const lists = { main: [{ name: 'Bauble', quantity: 4 }, { name: 'Island', quantity: 3 }], side: [{ name: 'Fury', quantity: 2 }] };
const clean = (l: typeof lists) => ({ main: withoutEmpty(l.main), side: withoutEmpty(l.side) });

describe('draft', () => {
  it('undoes and redoes single steps', () => {
    let s = startDraft(lists);
    s = draftReducer(s, { type: 'adjust', name: 'Island', board: 'main', delta: 1 });
    s = draftReducer(s, { type: 'adjust', name: 'Island', board: 'main', delta: 1 });
    s = draftReducer(s, { type: 'undo' });
    expect(s.lists.main.find((e) => e.name === 'Island')?.quantity).toBe(4);
    s = draftReducer(s, { type: 'redo' });
    expect(s.lists.main.find((e) => e.name === 'Island')?.quantity).toBe(5);
    s = draftReducer(s, { type: 'adjust', name: 'Bauble', board: 'main', delta: -1 });
    expect(s.future).toEqual([]);
  });

  it('records swaps and moves as pairs', () => {
    let s = startDraft(lists);
    s = draftReducer(s, { type: 'swap', out: { name: 'Bauble', board: 'main' }, in: { name: 'Otawara', board: 'main' } });
    s = draftReducer(s, { type: 'move', name: 'Fury', from: 'side' });
    s = draftReducer(s, { type: 'adjust', name: 'Island', board: 'main', delta: -1 });
    const { pairs, singles } = pairChanges(diffDeck(lists, clean(s.lists)), s.swaps);
    expect(pairs.map((p) => `${p.out.name}>${p.in.name}:${p.in.board}`)).toEqual(['Bauble>Otawara:main', 'Fury>Fury:main']);
    expect(singles).toEqual([{ name: 'Island', board: 'main', delta: -1 }]);
  });

  it('drops a pair once one side of it is undone by hand', () => {
    let s = startDraft(lists);
    s = draftReducer(s, { type: 'swap', out: { name: 'Bauble', board: 'main' }, in: { name: 'Otawara', board: 'main' } });
    s = draftReducer(s, { type: 'adjust', name: 'Otawara', board: 'main', delta: -1 });
    const { pairs, singles } = pairChanges(diffDeck(lists, clean(s.lists)), s.swaps);
    expect(pairs).toEqual([]);
    expect(singles).toEqual([{ name: 'Bauble', board: 'main', delta: -1 }]);
  });

  it('ignores removing a card that is already at zero', () => {
    const s = startDraft(lists);
    expect(draftReducer(s, { type: 'adjust', name: 'Nope', board: 'main', delta: -1 })).toBe(s);
  });
});
