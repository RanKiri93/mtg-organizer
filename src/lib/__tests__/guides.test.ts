import { describe, expect, it } from 'vitest';
import type { SideboardGuide } from '../../data/db';
import { afterSideboarding, playableGuides } from '../guides';

const entry = (quantity: number, name: string) => ({ quantity, name });
const guide = (ins: ReturnType<typeof entry>[], outs: ReturnType<typeof entry>[]): SideboardGuide => ({ id: 'g', opponent: 'Living End', in: ins, out: outs, notes: '' });

const main = [entry(4, 'Bolt'), entry(2, 'Heat'), entry(1, 'Spell Snare')];
const side = [entry(2, 'Hearse'), entry(2, 'Spell Snare')];

describe('playing after sideboarding', () => {
  it('swaps the cards, dropping ones fully cut and adding to ones already in the main deck', () => {
    expect(afterSideboarding(main, side, guide([entry(1, 'Hearse'), entry(2, 'Spell Snare')], [entry(1, 'Bolt'), entry(2, 'Heat')]))).toEqual([
      entry(3, 'Bolt'),
      entry(3, 'Spell Snare'),
      entry(1, 'Hearse'),
    ]);
  });

  it('leaves the deck itself alone', () => {
    const before = structuredClone({ main, side });
    afterSideboarding(main, side, guide([entry(2, 'Hearse')], [entry(2, 'Bolt')]));
    expect({ main, side }).toEqual(before);
  });

  it('uses only the copies the deck still has when a plan is out of date', () => {
    expect(afterSideboarding(main, side, guide([entry(4, 'Hearse'), entry(1, 'Gone')], [entry(3, 'Heat'), entry(1, 'Also gone')]))).toEqual([
      entry(4, 'Bolt'),
      entry(1, 'Spell Snare'),
      entry(2, 'Hearse'),
    ]);
  });

  it('offers only plans that swap something', () => {
    const real = guide([entry(1, 'Hearse')], []);
    expect(playableGuides([guide([], []), real])).toEqual([real]);
  });
});
