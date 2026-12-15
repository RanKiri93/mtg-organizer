import { describe, expect, it } from 'vitest';
import type { MatchResult } from '../../data/db';
import { against, byOpponent, formatRecord, outcome, record, suggestOpponents, winRate } from '../matches';

let n = 0;
const m = (opponent: string, won: number, lost: number, at = ++n): MatchResult => ({ id: `${opponent}${at}`, at, opponent, won, lost, note: '' });

describe('match records', () => {
  it('reads the outcome from the games won and lost', () => {
    expect([outcome(m('a', 2, 1)), outcome(m('a', 0, 1)), outcome(m('a', 1, 1))]).toEqual(['win', 'loss', 'draw']);
  });

  it('counts draws in the record but not in the win rate', () => {
    const r = record([m('a', 2, 0), m('a', 2, 1), m('a', 1, 2), m('a', 1, 1)]);
    expect(formatRecord(r)).toBe('2–1–1');
    expect(winRate(r)).toBeCloseTo(2 / 3);
    expect(winRate(record([m('a', 1, 1)]))).toBeNull();
    expect(formatRecord(record([m('a', 2, 0)]))).toBe('1–0');
  });

  it('groups opponents whatever their capitals and spacing, most played first', () => {
    const all = [m('Burn', 2, 0), m('living end', 0, 2), m(' Living  End', 2, 1), m('Living End', 2, 1)];
    expect(byOpponent(all)).toEqual([
      { opponent: 'Living End', wins: 2, losses: 1, draws: 0 },
      { opponent: 'Burn', wins: 1, losses: 0, draws: 0 },
    ]);
    expect(against(all, 'LIVING END')).toHaveLength(3);
  });

  it('offers guide matchups and past opponents once each, narrowed by typing', () => {
    const played = [m('burn', 2, 0), m('Tron', 2, 0)];
    expect(suggestOpponents(['Living End', 'Burn'], played, '')).toEqual(['Living End', 'Burn', 'Tron']);
    expect(suggestOpponents(['Living End', 'Burn'], played, 'tr')).toEqual(['Tron']);
    expect(suggestOpponents(['Living End', 'Burn'], played, 'burn')).toEqual([]);
  });
});
