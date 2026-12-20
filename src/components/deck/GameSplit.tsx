// Games won before and after sideboarding, on one line under a match record.
import type { MatchResult } from '../../data/db';
import { byGame, formatRecord, winRate, type MatchRecord } from '../../lib/matches';
import { pct } from '../ui';

/** `brief` leaves out the percentages and the count of matches that don't say. */
export function GameSplit({ matches, brief = false, className = '' }: { matches: MatchResult[]; brief?: boolean; className?: string }) {
  const split = byGame(matches);
  if (!split) return null;
  const part = (text: string, r: MatchRecord) => {
    const rate = winRate(r);
    return (
      <span className="whitespace-nowrap">
        {`${text} ${formatRecord(r)}`}
        {!brief && rate !== null && <span className="text-muted">{` (${pct(rate)})`}</span>}
      </span>
    );
  };
  return (
    <p className={`m-0 ${className}`}>
      {part('Game one', split.gameOne)}
      {' · '}
      {part(brief ? 'sideboarded' : 'After sideboarding', split.sideboarded)}
      {!brief && split.unknown > 0 && (
        <span className="text-muted">{` · leaves out ${split.unknown} match${split.unknown === 1 ? " that doesn't" : "es that don't"} say who won game one`}</span>
      )}
    </p>
  );
}
