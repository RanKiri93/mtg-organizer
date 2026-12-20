// A match being played right now at a real table: life totals, games won and
// who started, until it's saved to the deck's match log. Kept in this browser's
// storage, so a locked phone or a closed app doesn't lose it.
import type { MatchResult, SideboardGuide } from '../data/db';
import { opponentKey } from './matches';

export const START_LIFE = 20;
/** Taps this close together are one change: five quick taps are "−5", not five lines on the pad. */
const GROUP_MS = 1500;

export type Player = 'me' | 'them';
export type GameResult = 'won' | 'lost' | 'drawn';
export type Start = NonNullable<MatchResult['start']>;

export interface LifeChange {
  who: Player;
  delta: number;
  at: number;
}

export interface Game {
  start?: Start;
  changes: LifeChange[];
  /** Missing while the game is being played. */
  result?: GameResult;
}

export interface LiveMatch {
  id: string;
  startedAt: number;
  opponent: string;
  bestOf: 1 | 3;
  /** In order played; only the last can be unfinished. */
  games: Game[];
}

export const newMatch = (opts: { opponent: string; bestOf: 1 | 3; start?: Start }, now: number): LiveMatch => ({
  id: crypto.randomUUID(),
  startedAt: now,
  opponent: opts.opponent,
  bestOf: opts.bestOf,
  games: [{ ...(opts.start && { start: opts.start }), changes: [] }],
});

/** The game being played, or undefined between games and after the last one. */
export const currentGame = (m: LiveMatch): Game | undefined => {
  const last = m.games[m.games.length - 1];
  return last && !last.result ? last : undefined;
};

const replaceLast = (m: LiveMatch, game: Game): LiveMatch => ({ ...m, games: [...m.games.slice(0, -1), game] });

export function changeLife(m: LiveMatch, who: Player, delta: number, now: number): LiveMatch {
  const game = currentGame(m);
  if (!game) return m;
  const last = game.changes[game.changes.length - 1];
  if (last?.who !== who || now - last.at > GROUP_MS) return replaceLast(m, { ...game, changes: [...game.changes, { who, delta, at: now }] });
  const sum = last.delta + delta;
  const before = game.changes.slice(0, -1);
  // A slip tapped straight back leaves nothing on the pad.
  return replaceLast(m, { ...game, changes: sum ? [...before, { who, delta: sum, at: now }] : before });
}

export function undoLife(m: LiveMatch): LiveMatch {
  const game = currentGame(m);
  return game?.changes.length ? replaceLast(m, { ...game, changes: game.changes.slice(0, -1) }) : m;
}

/** Every total a player has been at, as on a paper life pad: 20, 17, 14. */
export function lifeTrail(game: Game, who: Player): number[] {
  const trail = [START_LIFE];
  for (const c of game.changes) if (c.who === who) trail.push(trail[trail.length - 1] + c.delta);
  return trail;
}

export const lifeOf = (game: Game, who: Player) => lifeTrail(game, who).at(-1)!;

/** How the game looks to have ended, going by life, or undefined while both players are alive. */
export function likelyResult(game: Game): GameResult | undefined {
  const me = lifeOf(game, 'me') <= 0;
  const them = lifeOf(game, 'them') <= 0;
  return me && them ? 'drawn' : me ? 'lost' : them ? 'won' : undefined;
}

export function endGame(m: LiveMatch, result: GameResult): LiveMatch {
  const game = currentGame(m);
  return game ? replaceLast(m, { ...game, result }) : m;
}

/** Back into the last game, after tapping a result by mistake. */
export function reopenGame(m: LiveMatch): LiveMatch {
  const last = m.games[m.games.length - 1];
  if (!last?.result) return m;
  const { result: _, ...game } = last;
  return replaceLast(m, game);
}

export const startGame = (m: LiveMatch, start?: Start): LiveMatch =>
  currentGame(m) ? m : { ...m, games: [...m.games, { ...(start && { start }), changes: [] }] };

export const score = (m: LiveMatch) => ({
  won: m.games.filter((g) => g.result === 'won').length,
  lost: m.games.filter((g) => g.result === 'lost').length,
});

/** Someone has the games they need. Drawn games count for nobody, so a best of one goes on after one. */
export function isDecided(m: LiveMatch): boolean {
  const { won, lost } = score(m);
  return Math.max(won, lost) >= (m.bestOf === 3 ? 2 : 1);
}

/** Who probably starts the next game: the loser chooses, and nearly always plays first. A drawn game changes nothing. */
export function nextStart(m: LiveMatch): Start | undefined {
  const last = m.games[m.games.length - 1];
  if (last?.result === 'won') return 'draw';
  if (last?.result === 'lost') return 'play';
  return last?.start;
}

/** The match as the log keeps it. Its start is game one's, and how game one went is kept to tell it from the sideboarded games. */
export function toResult(m: LiveMatch, note: string): MatchResult {
  const { start, result: gameOne } = m.games[0] ?? {};
  return {
    id: m.id,
    at: m.startedAt,
    opponent: m.opponent.trim().replace(/\s+/g, ' ') || 'Unknown deck',
    ...score(m),
    note: note.trim(),
    ...(start && { start }),
    ...(gameOne && { gameOne }),
  };
}

/** The sideboard plan for an opponent, however the name is typed. */
export const guideFor = (guides: SideboardGuide[], opponent: string) =>
  opponentKey(opponent) ? guides.find((g) => opponentKey(g.opponent) === opponentKey(opponent)) : undefined;

// --- Storage ---------------------------------------------------------------

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageKey = (deckId: string) => `live-match:${deckId}`;

const readable = (m: LiveMatch | null): m is LiveMatch =>
  typeof m?.id === 'string' &&
  typeof m.startedAt === 'number' &&
  typeof m.opponent === 'string' &&
  Array.isArray(m.games) &&
  m.games.length > 0 &&
  m.games.every((g) => Array.isArray(g?.changes));

/** The deck's unfinished match, if there is one that can still be read. */
export function loadMatch(deckId: string, store?: Store): LiveMatch | undefined {
  try {
    const m = JSON.parse((store ?? localStorage).getItem(storageKey(deckId)) ?? 'null') as LiveMatch | null;
    return readable(m) ? m : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the match, or forgets it when given none. False when the browser wouldn't store it. */
export function storeMatch(deckId: string, match: LiveMatch | undefined, store?: Store): boolean {
  try {
    const s = store ?? localStorage;
    if (match) s.setItem(storageKey(deckId), JSON.stringify(match));
    else s.removeItem(storageKey(deckId));
    return true;
  } catch {
    return false;
  }
}
