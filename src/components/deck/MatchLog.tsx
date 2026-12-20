// Results of matches played with the deck: a quick form to log one, the record
// overall and per opponent, and the matches themselves, newest first.
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Deck, MatchResult } from '../../data/db';
import { deleteMatch, saveMatch, useDecks } from '../../data/repo';
import { loadMatch } from '../../lib/liveMatch';
import { SCORES, against, byOpponent, byStart, dayOf, formatRecord, newestFirst, outcome, playedAt, record, suggestOpponents, winRate, type MatchRecord } from '../../lib/matches';
import { otherMatches } from '../../lib/results';
import { Button, Panel, fieldClass, pct } from '../ui';
import { GameSplit } from './GameSplit';

const SHOWN = 5;
const SUGGESTED = 8;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const tone = { win: 'bg-plus-bg text-plus', loss: 'bg-minus-bg text-minus', draw: 'bg-raised text-soft' };
const label = { win: 'Win', loss: 'Loss', draw: 'Draw' };
const rateText = (r: MatchRecord) => {
  const rate = winRate(r);
  return rate === null ? '–' : pct(rate);
};

function MatchForm({ deck, match, onDone }: { deck: Deck; match?: MatchResult; onDone: () => void }) {
  const [opponent, setOpponent] = useState(match?.opponent ?? '');
  const [score, setScore] = useState<readonly [number, number] | null>(match ? [match.won, match.lost] : null);
  const [note, setNote] = useState(match?.note ?? '');
  const [start, setStart] = useState<MatchResult['start']>(match?.start);
  const [gameOne, setGameOne] = useState<MatchResult['gameOne']>(match?.gameOne);
  // When it's being logged, or when it was: the date field starts there.
  const [at] = useState(() => match?.at ?? Date.now());
  const [day, setDay] = useState(() => dayOf(at));
  const group = useId();
  const decks = useDecks();
  const suggestions = suggestOpponents(
    deck.sideboardGuides.map((g) => g.opponent),
    deck.matches ?? [],
    opponent,
    otherMatches(decks ?? [], deck),
  ).slice(0, SUGGESTED);

  // Any other score already says who won game one, unless the match was followed live and knows better.
  const split = !!score && score[0] > 0 && score[1] > 0;
  const sameScore = score?.[0] === match?.won && score?.[1] === match?.lost;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!score) return;
    await saveMatch(deck.id, {
      id: match?.id ?? crypto.randomUUID(),
      at: playedAt(day, at, (deck.matches ?? []).filter((m) => m.id !== match?.id)),
      opponent: opponent.trim().replace(/\s+/g, ' ') || 'Unknown deck',
      won: score[0],
      lost: score[1],
      note: note.trim(),
      ...(start && { start }),
      ...(gameOne && (split || sameScore) && { gameOne }),
    });
    onDone();
  };
  const remove = async () => {
    if (!match || !confirm(`Delete this match against ${match.opponent}?`)) return;
    await deleteMatch(deck.id, match.id);
    onDone();
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-2xl bg-ink p-4">
      <div>
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-muted">Opponent's deck</span>
          <input autoFocus className={fieldClass} value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="Living End" autoComplete="off" />
        </label>
        {suggestions.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {suggestions.map((n) => (
              <button key={n} type="button" onClick={() => setOpponent(n)} className="min-h-9 cursor-pointer rounded-full border border-line bg-transparent px-3.5 text-[13px] text-soft hover:bg-raised">
                {n}
              </button>
            ))}
          </div>
        )}
      </div>
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-1.5 text-[13px] text-muted">Score, your games first</legend>
        <div className="flex flex-wrap gap-1.5">
          {SCORES.map(([won, lost]) => {
            const o = outcome({ won, lost });
            const on = score?.[0] === won && score[1] === lost;
            return (
              <label
                key={`${won}-${lost}`}
                className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-[15px] font-semibold tabular-nums has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-mana-u ${on ? 'border-bone bg-bone text-ink' : `border-transparent ${tone[o]} hover:border-line`}`}
              >
                <input type="radio" name={group} required className="sr-only" checked={on} onChange={() => setScore([won, lost])} aria-label={`${label[o]}, ${won} to ${lost}`} />
                {`${won}–${lost}`}
              </label>
            );
          })}
        </div>
      </fieldset>
      {split && (
        <div role="group" aria-labelledby={`${group}-first`}>
          <span id={`${group}-first`} className="mb-1.5 block text-[13px] text-muted">
            Who won game one? (optional)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {(['won', 'lost'] as const).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={gameOne === g}
                onClick={() => setGameOne((cur) => (cur === g ? undefined : g))}
                className={`min-h-11 cursor-pointer rounded-full border px-4 text-[15px] ${gameOne === g ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`}
              >
                {g === 'won' ? 'I did' : 'They did'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div role="group" aria-labelledby={`${group}-start`}>
        <span id={`${group}-start`} className="mb-1.5 block text-[13px] text-muted">
          Game one (optional)
        </span>
        <div className="flex flex-wrap gap-1.5">
          {(['play', 'draw'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={start === s}
              onClick={() => setStart((cur) => (cur === s ? undefined : s))}
              className={`min-h-11 cursor-pointer rounded-full border px-4 text-[15px] ${start === s ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`}
            >
              {`On the ${s}`}
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Date played</span>
        <input type="date" required className={`${fieldClass} min-h-11 max-w-56 [color-scheme:dark]`} value={day} min="1993-01-01" max={dayOf(Math.max(at, Date.now()))} onChange={(e) => setDay(e.target.value)} />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Note (optional)</span>
        <input className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What decided it?" autoComplete="off" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!score}>
          Save match
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {match && (
          <Button variant="ghost" className="text-minus" onClick={remove}>
            Delete
          </Button>
        )}
      </div>
    </form>
  );
}

export function MatchLog({ deck }: { deck: Deck }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const matches = newestFirst(deck.matches ?? []);
  const total = record(matches);
  const starts = byStart(matches);

  // How the current list is doing, once there are matches from before its last change to tell apart.
  const changedAt = (deck.history ?? []).findLast((r) => r.changes.length > 0)?.at;
  const since = changedAt === undefined ? [] : matches.filter((m) => m.at >= changedAt);
  const split = changedAt !== undefined && since.length > 0 && since.length < matches.length;

  return (
    <Panel
      title="Matches"
      action={
        editing !== 'new' && (
          <div className="flex flex-wrap gap-2">
            <Link to={`/decks/${deck.id}/match`} className="inline-flex min-h-11 items-center rounded-full bg-bone px-5 text-[15px] font-semibold text-ink no-underline hover:bg-white">
              {loadMatch(deck.id) ? 'Resume match' : 'Start a match'}
            </Link>
            <Button variant="outline" onClick={() => setEditing('new')}>
              Log a result
            </Button>
          </div>
        )
      }
    >
      <div className="flex flex-col gap-5">
        {editing === 'new' && <MatchForm deck={deck} onDone={() => setEditing(null)} />}
        {matches.length === 0 ? (
          editing !== 'new' && <p className="m-0 text-soft">No matches yet. Start one to keep life totals while you play, or log a result afterwards, and see your win rate against each deck.</p>
        ) : (
          <div className="flex flex-wrap gap-x-8 gap-y-6">
            <div className="min-w-0 flex-[1_1_300px]">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-display text-[34px] font-extrabold leading-tight tracking-tight sm:text-[44px]">{formatRecord(total)}</span>
                {winRate(total) !== null && <span className="text-soft">{`${rateText(total)} of matches won${total.draws ? ', not counting draws' : ''}`}</span>}
              </div>
              {starts && (
                <p className="m-0 mt-1 text-[13px] text-soft">
                  {(['play', 'draw'] as const).map((s, i) => (
                    <span key={s} className="whitespace-nowrap">
                      {i > 0 && ' · '}
                      {`On the ${s} ${formatRecord(starts[s])}`}
                      {winRate(starts[s]) !== null && <span className="text-muted">{` (${rateText(starts[s])})`}</span>}
                    </span>
                  ))}
                  {starts.recorded < matches.length && <span className="text-muted">{` · from the ${starts.recorded} of ${matches.length} matches that say who started`}</span>}
                </p>
              )}
              <GameSplit matches={matches} className="mt-1 text-[13px] text-soft" />
              {split && <p className="m-0 mt-1 text-[13px] text-muted">{`${formatRecord(record(since))} since you last changed the list, ${dateFormat.format(changedAt)}`}</p>}
              <table className="mt-4 w-full border-collapse text-sm">
                <thead>
                  <tr className="text-left text-[12px] text-muted">
                    <th className="pb-1.5 font-normal">Against</th>
                    <th className="pb-1.5 pl-3 text-right font-normal">Record</th>
                    <th className="pb-1.5 pl-3 text-right font-normal">Won</th>
                  </tr>
                </thead>
                <tbody>
                  {byOpponent(matches).map((r) => (
                    <tr key={r.opponent} className="border-t border-line">
                      <td className="py-2 [overflow-wrap:anywhere]">
                        {r.opponent}
                        <GameSplit brief matches={against(matches, r.opponent)} className="text-[12px] text-muted" />
                      </td>
                      <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{formatRecord(r)}</td>
                      <td className="py-2 pl-3 text-right tabular-nums text-soft">{rateText(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="min-w-0 flex-[2_1_360px]">
              <h3 className="m-0 mb-2 text-[13px] font-normal text-muted">Latest</h3>
              <ul className="m-0 list-none p-0">
                {(all ? matches : matches.slice(0, SHOWN)).map((m) =>
                  editing === m.id ? (
                    <li key={m.id} className="py-2">
                      <MatchForm deck={deck} match={m} onDone={() => setEditing(null)} />
                    </li>
                  ) : (
                    <li key={m.id} className="flex items-center gap-3 border-t border-line py-2">
                      <span className={`w-14 shrink-0 rounded-full py-1 text-center text-sm font-semibold tabular-nums ${tone[outcome(m)]}`} title={label[outcome(m)]}>
                        {`${m.won}–${m.lost}`}
                      </span>
                      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <div className="flex flex-wrap items-baseline gap-x-2 text-[15px]">
                          {m.opponent}
                          <span className="text-[13px] text-muted">
                            {dateFormat.format(m.at)}
                            {m.start && ` · on the ${m.start}`}
                            {m.won > 0 && m.lost > 0 && m.gameOne && ` · ${m.gameOne === 'drawn' ? 'drew' : m.gameOne} game one`}
                          </span>
                        </div>
                        {m.note && <div className="text-[13px] text-soft">{m.note}</div>}
                      </div>
                      <Button variant="ghost" className="px-3 text-sm" aria-label={`Edit match against ${m.opponent}, ${dateFormat.format(m.at)}`} onClick={() => setEditing(m.id)}>
                        Edit
                      </Button>
                    </li>
                  ),
                )}
              </ul>
              {matches.length > SHOWN && (
                <Button variant="ghost" className="-ml-3 mt-1" onClick={() => setAll((a) => !a)}>
                  {all ? 'Show fewer' : `Show all ${matches.length}`}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
