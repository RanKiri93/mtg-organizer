import { describe, expect, it } from 'vitest';
import type { MatchResult } from '../../data/db';
import { against, byGame, byOpponent, byStart, byVersion, dayOf, formatRecord, gameOneOf, outcome, playedAt, record, suggestOpponents, winRate } from '../matches';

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

  it('splits the record by who started game one, leaving out matches that do not say', () => {
    expect(byStart([m('a', 2, 0), m('b', 0, 2)])).toBeNull();
    const all = [
      { ...m('a', 2, 0), start: 'play' as const },
      { ...m('a', 2, 1), start: 'play' as const },
      { ...m('b', 1, 2), start: 'play' as const },
      { ...m('b', 0, 2), start: 'draw' as const },
      { ...m('c', 1, 1), start: 'draw' as const },
      m('c', 2, 0),
    ];
    expect(byStart(all)).toEqual({
      play: { wins: 2, losses: 1, draws: 0 },
      draw: { wins: 0, losses: 1, draws: 1 },
      recorded: 5,
    });
    expect(byStart([{ ...m('a', 2, 0), start: 'draw' as const }])?.play).toEqual({ wins: 0, losses: 0, draws: 0 });
  });

  it('offers guide matchups and past opponents once each, narrowed by typing', () => {
    const played = [m('burn', 2, 0), m('Tron', 2, 0)];
    expect(suggestOpponents(['Living End', 'Burn'], played, '')).toEqual(['Living End', 'Burn', 'Tron']);
    expect(suggestOpponents(['Living End', 'Burn'], played, 'tr')).toEqual(['Tron']);
    expect(suggestOpponents(['Living End', 'Burn'], played, 'burn')).toEqual([]);
    // Those met with other decks come last, and never twice.
    expect(suggestOpponents(['Living End'], played, '', [m('BURN', 2, 0), m('Storm', 0, 2)])).toEqual(['Living End', 'burn', 'Tron', 'Storm']);
  });
});

describe('games before and after sideboarding', () => {
  it('knows game one from a one-sided score, or when it was recorded', () => {
    expect([gameOneOf(m('a', 2, 0)), gameOneOf(m('a', 0, 1)), gameOneOf(m('a', 2, 1)), gameOneOf(m('a', 0, 0))]).toEqual(['won', 'lost', undefined, undefined]);
    expect(gameOneOf({ won: 2, lost: 1, gameOne: 'lost' })).toBe('lost');
    expect(gameOneOf({ won: 2, lost: 0, gameOne: 'drawn' })).toBe('drawn');
    // A record that contradicts the score gives way to it.
    expect(gameOneOf({ won: 2, lost: 0, gameOne: 'lost' })).toBe('won');
  });

  it('counts single games, leaving out matches that do not say', () => {
    const all = [m('a', 2, 0), m('a', 0, 2), { ...m('a', 2, 1), gameOne: 'lost' as const }, { ...m('a', 1, 2), gameOne: 'won' as const }, m('a', 1, 0), m('a', 2, 1)];
    expect(byGame(all)).toEqual({ gameOne: { wins: 3, losses: 2, draws: 0 }, sideboarded: { wins: 3, losses: 3, draws: 0 }, unknown: 1 });
  });

  it('does not take a win off a match whose game one was drawn', () => {
    expect(byGame([{ ...m('a', 2, 0), gameOne: 'drawn' }])).toEqual({ gameOne: { wins: 0, losses: 0, draws: 1 }, sideboarded: { wins: 2, losses: 0, draws: 0 }, unknown: 0 });
  });

  it('has nothing to say without a game known to be sideboarded', () => {
    expect(byGame([])).toBeNull();
    expect(byGame([m('a', 1, 0), m('a', 0, 1), m('a', 1, 2)])).toBeNull();
  });
});

describe('matches per deck version', () => {
  const change = [{ name: 'Island', board: 'main' as const, delta: 1 }];
  const rev = (id: string, at: number, changes: typeof change = change) => ({ id, at, note: '', changes });

  it('gives each match to the list in use when it was played', () => {
    const history = [rev('made', 100, []), rev('first', 200), rev('second', 300)];
    const all = [m('a', 2, 0, 150), m('b', 2, 0, 200), m('c', 0, 2, 299), m('d', 2, 0, 999)];
    const got = byVersion(history, all);
    expect([...got].map(([id, ms]) => [id, ms.map((x) => x.opponent)])).toEqual([
      ['made', ['a']],
      ['first', ['b', 'c']],
      ['second', ['d']],
    ]);
  });

  it('ignores entries that changed no cards, and matches from before the history', () => {
    const got = byVersion([rev('made', 100, []), rev('note', 200, [])], [m('old', 2, 0, 50), m('a', 2, 0, 250)]);
    expect([...got.keys()]).toEqual(['made']);
    expect(got.get('made')!.map((x) => x.opponent)).toEqual(['a']);
    expect(byVersion([], [m('a', 2, 0)]).size).toBe(0);
  });
});

describe('the day a match was played', () => {
  const now = new Date(2026, 2, 7, 18, 30).getTime();

  it('keeps the exact moment when the day is not changed', () => {
    expect(dayOf(now)).toBe('2026-03-07');
    expect(playedAt('2026-03-07', now, [])).toBe(now);
    expect(playedAt('', now, [])).toBe(now);
  });

  it('gives a match moved to today the present moment, not tonight', () => {
    const before = new Date(2026, 2, 1, 12).getTime();
    expect(playedAt('2026-03-07', before, [], now)).toBe(now);
  });

  it('puts a match from another day after everything else that day', () => {
    const first = playedAt('2026-03-05', now, []);
    expect(dayOf(first)).toBe('2026-03-05');
    expect(first).toBeGreaterThan(new Date(2026, 2, 5, 23, 0).getTime());
    const second = playedAt('2026-03-05', now, [{ at: first }, { at: now }]);
    expect(second).toBeGreaterThan(first);
    expect(dayOf(second)).toBe('2026-03-05');
  });
});
