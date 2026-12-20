import { describe, expect, it } from 'vitest';
import type { Format, MatchResult } from '../../data/db';
import { allMatches, filterMatches, matchupTable, otherMatches, pickMatches } from '../results';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1000 * DAY;
const m = (opponent: string, won: number, lost: number, daysAgo: number): MatchResult => ({ id: `${opponent}${daysAgo}`, at: NOW - daysAgo * DAY, opponent, won, lost, note: '' });
const deck = (id: string, format: Format, matches?: MatchResult[]) => ({ id, name: id.toUpperCase(), format, matches });

const all = allMatches([
  deck('elves', 'modern', [m('Burn', 2, 0, 40), m('Unknown deck', 0, 2, 3), m('Unknown deck', 0, 2, 2), m('Unknown deck', 2, 0, 1)]),
  deck('tron', 'modern', [m('burn ', 0, 2, 5), m('Living End', 1, 1, 100)]),
  deck('faeries', 'pauper', [m('Burn', 2, 1, 10)]),
  deck('new', 'modern'),
]);

describe('results of all decks', () => {
  it('lists every match newest first, with its deck', () => {
    expect(all).toHaveLength(7);
    expect(all[0]).toMatchObject({ deckName: 'ELVES', opponent: 'Unknown deck', won: 2 });
    expect(all.at(-1)).toMatchObject({ deckId: 'tron', opponent: 'Living End' });
  });

  it('filters by format and by how long ago, counting the day on the edge', () => {
    expect(filterMatches(all, { format: 'pauper' }, NOW).map((x) => x.deckId)).toEqual(['faeries']);
    expect(filterMatches(all, { days: 10 }, NOW)).toHaveLength(5);
    expect(filterMatches(all, { format: 'modern', days: 30 }, NOW)).toHaveLength(4);
    expect(filterMatches(all, {}, NOW)).toHaveLength(7);
  });

  it('puts decks against opponents, whatever the spelling, with unknown opponents last', () => {
    const t = matchupTable(all);
    expect(t.decks.map((d) => [d.id, d.record.wins, d.record.losses, d.record.draws])).toEqual([
      ['elves', 2, 2, 0],
      ['tron', 0, 1, 1],
      ['faeries', 1, 0, 0],
    ]);
    expect(t.rows.map((r) => r.opponent.trim())).toEqual(['burn', 'Living End', 'Unknown deck']);
    expect(t.rows[0].record).toEqual({ wins: 2, losses: 1, draws: 0 });
    expect(t.rows[0].cells.get('tron')).toEqual({ wins: 0, losses: 1, draws: 0 });
    expect(t.rows[1].cells.has('elves')).toBe(false);
  });

  it('finds opponents met with other decks of the same format, leaving out unknown ones', () => {
    const decks = [deck('a', 'modern', [m('Burn', 2, 0, 1)]), deck('b', 'modern', [m('Tron', 2, 0, 1), m('Unknown deck', 2, 0, 2)]), deck('c', 'pauper', [m('Elves', 2, 0, 1)])];
    expect(otherMatches(decks, decks[0]).map((x) => x.opponent)).toEqual(['Tron']);
  });

  it('picks the matches behind one cell, row or column', () => {
    expect(pickMatches(all, { opponent: 'BURN' })).toHaveLength(3);
    expect(pickMatches(all, { deckId: 'tron' })).toHaveLength(2);
    expect(pickMatches(all, { deckId: 'tron', opponent: 'Burn' })).toHaveLength(1);
    expect(pickMatches(all, {})).toHaveLength(7);
  });
});
