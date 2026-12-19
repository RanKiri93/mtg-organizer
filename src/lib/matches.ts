// Match results logged for a deck, and the records worked out from them.
import type { MatchResult } from '../data/db';

/** Final scores you can log, yours first: best of three, then best of one. */
export const SCORES: readonly (readonly [number, number])[] = [
  [2, 0],
  [2, 1],
  [1, 1],
  [1, 2],
  [0, 2],
  [1, 0],
  [0, 1],
];

export interface MatchRecord {
  wins: number;
  losses: number;
  draws: number;
}

export interface MatchupRecord extends MatchRecord {
  opponent: string;
}

type Score = Pick<MatchResult, 'won' | 'lost'>;

export const outcome = (m: Score): 'win' | 'loss' | 'draw' => (m.won > m.lost ? 'win' : m.won < m.lost ? 'loss' : 'draw');

/** "Living End" and "living  end " are the same matchup. */
export const opponentKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export function record(matches: Score[]): MatchRecord {
  const r = { wins: 0, losses: 0, draws: 0 };
  for (const m of matches) {
    const o = outcome(m);
    if (o === 'win') r.wins++;
    else if (o === 'loss') r.losses++;
    else r.draws++;
  }
  return r;
}

/** Share of decided matches won (draws left out), or null when none were decided. */
export const winRate = (r: MatchRecord): number | null => (r.wins + r.losses ? r.wins / (r.wins + r.losses) : null);

/** "7–3", or "7–3–1" with draws. */
export const formatRecord = (r: MatchRecord) => `${r.wins}–${r.losses}${r.draws ? `–${r.draws}` : ''}`;

/**
 * Records for matches started on the play and on the draw (game one), or null
 * when no match says which. Matches without it are left out of both.
 */
export function byStart(matches: Pick<MatchResult, 'won' | 'lost' | 'start'>[]): { play: MatchRecord; draw: MatchRecord; recorded: number } | null {
  const play = matches.filter((m) => m.start === 'play');
  const draw = matches.filter((m) => m.start === 'draw');
  if (!play.length && !draw.length) return null;
  return { play: record(play), draw: record(draw), recorded: play.length + draw.length };
}

export const newestFirst = (matches: MatchResult[]) => [...matches].sort((a, b) => b.at - a.at);

export const against = (matches: MatchResult[], opponent: string) => matches.filter((m) => opponentKey(m.opponent) === opponentKey(opponent));

/** One record per opponent, most played first; named as in the latest match. */
export function byOpponent(matches: MatchResult[]): MatchupRecord[] {
  const groups = new Map<string, MatchResult[]>();
  for (const m of newestFirst(matches)) {
    const key = opponentKey(m.opponent);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length || a[0].opponent.localeCompare(b[0].opponent)).map((ms) => ({ opponent: ms[0].opponent, ...record(ms) }));
}

/** Opponents to offer while logging: sideboard-guide matchups first, then others already played, matching what's typed. */
export function suggestOpponents(guides: string[], matches: MatchResult[], typed: string): string[] {
  const names = new Map<string, string>();
  for (const n of [...guides, ...byOpponent(matches).map((m) => m.opponent)]) if (n.trim() && !names.has(opponentKey(n))) names.set(opponentKey(n), n);
  const q = opponentKey(typed);
  return [...names].filter(([key]) => key !== q && key.includes(q)).map(([, n]) => n);
}
