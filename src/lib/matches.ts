// Match results logged for a deck, and the records worked out from them.
import type { DeckRevision, MatchResult } from '../data/db';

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

/** How game one went: as recorded, or from the score when one player won every game. */
export function gameOneOf(m: Pick<MatchResult, 'won' | 'lost' | 'gameOne'>): MatchResult['gameOne'] {
  if (m.gameOne === 'drawn' || (m.gameOne && m[m.gameOne] > 0)) return m.gameOne;
  return m.won && !m.lost ? 'won' : m.lost && !m.won ? 'lost' : undefined;
}

export interface GameSplit {
  gameOne: MatchRecord;
  sideboarded: MatchRecord;
  /** Matches left out of both because nothing says who won game one. */
  unknown: number;
}

/**
 * Games (not matches) won and lost before and after sideboarding, or null when
 * no match is known to have had a game after sideboarding.
 */
export function byGame(matches: Pick<MatchResult, 'won' | 'lost' | 'gameOne'>[]): GameSplit | null {
  const split: GameSplit = { gameOne: { wins: 0, losses: 0, draws: 0 }, sideboarded: { wins: 0, losses: 0, draws: 0 }, unknown: 0 };
  for (const m of matches) {
    const first = gameOneOf(m);
    if (!first) {
      split.unknown++;
      continue;
    }
    split.gameOne[first === 'won' ? 'wins' : first === 'lost' ? 'losses' : 'draws']++;
    split.sideboarded.wins += m.won - (first === 'won' ? 1 : 0);
    split.sideboarded.losses += m.lost - (first === 'lost' ? 1 : 0);
  }
  return split.sideboarded.wins + split.sideboarded.losses ? split : null;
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

/**
 * Opponents to offer while logging, matching what's typed: sideboard-guide
 * matchups first, then others already played, then those met with other decks
 * (`elsewhere`), so one opponent goes by the same name everywhere.
 */
export function suggestOpponents(guides: string[], matches: MatchResult[], typed: string, elsewhere: MatchResult[] = []): string[] {
  const names = new Map<string, string>();
  for (const n of [...guides, ...[...byOpponent(matches), ...byOpponent(elsewhere)].map((m) => m.opponent)]) if (n.trim() && !names.has(opponentKey(n))) names.set(opponentKey(n), n);
  const q = opponentKey(typed);
  return [...names].filter(([key]) => key !== q && key.includes(q)).map(([, n]) => n);
}

/**
 * The matches played with each version of a deck, by the id of the history
 * entry that made it. A version lasts until the next change to the list.
 * Matches from before the history starts belong to no version.
 */
export function byVersion(history: DeckRevision[], matches: MatchResult[]): Map<string, MatchResult[]> {
  const versions = history.filter((r, i) => i === 0 || r.changes.length > 0);
  const out = new Map<string, MatchResult[]>();
  for (const m of matches) {
    const version = versions.findLast((r) => r.at <= m.at);
    if (version) out.set(version.id, [...(out.get(version.id) ?? []), m]);
  }
  return out;
}

const two = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of a moment, as a date field writes it: "2026-03-07". */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * When a match played on `day` took place. `at` (now, or when it was logged) is
 * kept if that is the same day. Another day only has a date, so the match goes
 * at its end: after any change made to the deck that day, and after the day's
 * other matches. Never later than `now`, for a match moved to today.
 */
export function playedAt(day: string, at: number, others: Pick<MatchResult, 'at'>[], now = Date.now()): number {
  if (day === dayOf(now) && day !== dayOf(at)) return now;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day === dayOf(at)) return at;
  const [y, m, d] = day.split('-').map(Number);
  const end = new Date(y, m - 1, d, 23, 59).getTime();
  return Math.max(end, ...others.filter((o) => dayOf(o.at) === day && dayOf(o.at + 1) === day).map((o) => o.at + 1));
}
