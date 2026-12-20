// Match results of every deck put together: what the Results page filters,
// and its table of decks against opponents.
import type { Deck, Format, MatchResult } from '../data/db';
import { newestFirst, opponentKey, record, type MatchRecord } from './matches';

/** A logged match with the deck it was played with. */
export interface DeckMatch extends MatchResult {
  deckId: string;
  deckName: string;
  format: Format;
}

type DeckWithMatches = Pick<Deck, 'id' | 'name' | 'format' | 'matches'>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The name matches are logged under when the opponent's deck was left empty. */
export const UNKNOWN_OPPONENT = 'Unknown deck';

/** Every match of every deck, newest first. */
export function allMatches(decks: DeckWithMatches[]): DeckMatch[] {
  const matches = decks.flatMap((d) => (d.matches ?? []).map((m) => ({ ...m, deckId: d.id, deckName: d.name, format: d.format })));
  return matches.sort((a, b) => b.at - a.at);
}

/** Matches played with other decks of the same format, whose opponents this deck may meet too. */
export const otherMatches = (decks: DeckWithMatches[], deck: Pick<Deck, 'id' | 'format'>): MatchResult[] =>
  decks.filter((d) => d.id !== deck.id && d.format === deck.format).flatMap((d) => (d.matches ?? []).filter((m) => opponentKey(m.opponent) !== opponentKey(UNKNOWN_OPPONENT)));

export interface ResultsFilter {
  format?: Format;
  /** Only matches from the last so many days. */
  days?: number;
}

export const filterMatches = (matches: DeckMatch[], { format, days }: ResultsFilter, now: number) =>
  matches.filter((m) => (!format || m.format === format) && (!days || m.at >= now - days * DAY_MS));

/** Matches picked in the table: by deck, by opponent, or both. */
export const pickMatches = (matches: DeckMatch[], pick: { deckId?: string; opponent?: string }) =>
  matches.filter((m) => (!pick.deckId || m.deckId === pick.deckId) && (!pick.opponent || opponentKey(m.opponent) === opponentKey(pick.opponent)));

export interface MatchupTable {
  /** Most played first. */
  decks: { id: string; name: string; record: MatchRecord }[];
  /** Most met first, matches without a known opponent last; `cells` only holds decks that met them. */
  rows: { opponent: string; record: MatchRecord; cells: Map<string, MatchRecord> }[];
}

function groupBy(matches: DeckMatch[], key: (m: DeckMatch) => string): Map<string, DeckMatch[]> {
  const groups = new Map<string, DeckMatch[]>();
  for (const m of matches) {
    const group = groups.get(key(m));
    if (group) group.push(m);
    else groups.set(key(m), [m]);
  }
  return groups;
}

/** Each deck's record against each opponent. Opponents are named as in their latest match. */
export function matchupTable(matches: DeckMatch[]): MatchupTable {
  const newest = newestFirst(matches) as DeckMatch[];
  const unknown = opponentKey(UNKNOWN_OPPONENT);
  const decks = [...groupBy(newest, (m) => m.deckId)].sort(([, a], [, b]) => b.length - a.length || a[0].deckName.localeCompare(b[0].deckName));
  const opponents = [...groupBy(newest, (m) => opponentKey(m.opponent))].sort(
    ([ka, a], [kb, b]) => Number(ka === unknown) - Number(kb === unknown) || b.length - a.length || a[0].opponent.localeCompare(b[0].opponent),
  );
  return {
    decks: decks.map(([id, ms]) => ({ id, name: ms[0].deckName, record: record(ms) })),
    rows: opponents.map(([, ms]) => ({
      opponent: ms[0].opponent,
      record: record(ms),
      cells: new Map([...groupBy(ms, (m) => m.deckId)].map(([id, own]) => [id, record(own)])),
    })),
  };
}
