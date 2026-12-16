import { describe, expect, it } from 'vitest';
import type { SideboardGuide } from '../../data/db';
import { sideboardSheet, splitColumns } from '../sideboardSheet';

const entry = (quantity: number, name: string) => ({ quantity, name });
const guide = (opponent: string, ins: ReturnType<typeof entry>[], outs: ReturnType<typeof entry>[], notes = ''): SideboardGuide => ({ id: opponent, opponent, in: ins, out: outs, notes });

const main = [entry(4, 'Bolt'), entry(2, 'Heat'), entry(1, 'Spell Snare')];
const side = [entry(2, 'Hearse'), entry(1, 'Spell Snare'), entry(2, 'Sink into Stupor // Soporific Springs')];

describe('sideboard sheet', () => {
  it('lines up every plan by card, in deck order', () => {
    const s = sideboardSheet([guide('A', [entry(1, 'Spell Snare'), entry(2, 'Hearse')], [entry(2, 'Heat'), entry(1, 'Bolt')]), guide('B', [entry(1, 'Hearse')], [entry(1, 'Heat')])], main, side);
    expect(s.in.map((r) => [r.name, r.counts])).toEqual([
      ['Hearse', [2, 1]],
      ['Spell Snare', [1, 0]],
      ['Sink into Stupor // Soporific Springs', [0, 0]],
    ]);
    // Main-deck cards that always stay in are left out.
    expect(s.out).toEqual([
      { name: 'Bolt', available: 4, counts: [1, 0] },
      { name: 'Heat', available: 2, counts: [2, 1] },
    ]);
    expect(s.columns.map((c) => [c.opponent, c.in, c.out, c.stale])).toEqual([
      ['A', 3, 3, false],
      ['B', 1, 1, false],
    ]);
  });

  it('puts both spellings of a double-faced card on one row', () => {
    const s = sideboardSheet([guide('A', [entry(2, 'Sink into Stupor')], [])], main, side);
    expect(s.in).toHaveLength(3);
    expect(s.in[2].counts).toEqual([2]);
  });

  it('still shows a card the deck no longer has, and marks the plan', () => {
    const s = sideboardSheet([guide('A', [entry(1, 'Blood Moon')], [entry(1, 'Bolt')])], main, side);
    expect(s.in.at(-1)).toEqual({ name: 'Blood Moon', available: 0, counts: [1] });
    expect(s.columns[0].stale).toBe(true);
  });

  it('splits many matchups into even tables', () => {
    expect(splitColumns(3, 10)).toEqual([[0, 1, 2]]);
    expect(splitColumns(12, 10).map((t) => t.length)).toEqual([6, 6]);
    expect(splitColumns(21, 10).flat()).toHaveLength(21);
    expect(splitColumns(0, 10)).toEqual([]);
  });
});
