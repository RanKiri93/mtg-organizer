// Match results of all decks together: how each deck does against each
// opponent, and the matches behind any of those records.
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Format } from '../data/db';
import { useDecks } from '../data/repo';
import { byStart, formatRecord, outcome, record, winRate, type MatchRecord } from '../lib/matches';
import { allMatches, filterMatches, matchupTable, pickMatches } from '../lib/results';
import { GameSplit } from '../components/deck/GameSplit';
import { Button, Panel, pct } from '../components/ui';

const SHOWN = 10;
const PERIODS: [number | undefined, string][] = [
  [undefined, 'All time'],
  [90, 'Last 90 days'],
  [30, 'Last 30 days'],
];
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const chip = (on: boolean) => `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;
const tone = { win: 'bg-plus-bg text-plus', loss: 'bg-minus-bg text-minus', draw: 'bg-raised text-soft' };
const label = { win: 'Win', loss: 'Loss', draw: 'Draw' };
/** Green when ahead, red when behind. */
const recordTone = (r: MatchRecord) => tone[outcome({ won: r.wins, lost: r.losses })];
const formatName = (f: string) => f[0].toUpperCase() + f.slice(1);
const spoken = (r: MatchRecord) => `${r.wins} won, ${r.losses} lost${r.draws ? `, ${r.draws} drawn` : ''}`;

interface Pick {
  deckId?: string;
  opponent?: string;
}

export function ResultsPage() {
  const decks = useDecks();
  const [format, setFormat] = useState<Format>();
  const [days, setDays] = useState<number>();
  const [pick, setPick] = useState<Pick>({});
  const [showAll, setShowAll] = useState(false);
  const listTop = useRef<HTMLDivElement>(null);

  const every = useMemo(() => allMatches(decks ?? []), [decks]);
  const matches = useMemo(() => filterMatches(every, { format, days }, Date.now()), [every, format, days]);
  const table = useMemo(() => matchupTable(matches), [matches]);
  if (!decks) return null;

  const formats = [...new Set(every.map((m) => m.format))];
  const total = record(matches);
  const rate = winRate(total);
  const starts = byStart(matches);
  const picked = pickMatches(matches, pick);
  const pickedDeck = pick.deckId && decks.find((d) => d.id === pick.deckId)?.name;
  const title = [pickedDeck, pick.opponent && `against ${pick.opponent}`].filter(Boolean).join(' ');

  const choose = (next: Pick) => {
    const same = next.deckId === pick.deckId && next.opponent === pick.opponent;
    setPick(same ? {} : next);
    setShowAll(false);
    // The matches are below the table, often off a phone's screen.
    if (!same) requestAnimationFrame(() => listTop.current?.scrollIntoView({ block: 'nearest' }));
  };
  const refilter = (change: () => void) => {
    change();
    setPick({});
    setShowAll(false);
  };

  const cell = (r: MatchRecord | undefined, target: Pick, name: string) =>
    r ? (
      <button
        type="button"
        aria-pressed={pick.deckId === target.deckId && pick.opponent === target.opponent}
        aria-label={`${name}: ${spoken(r)}. Show matches`}
        onClick={() => choose(target)}
        className={`min-h-10 w-full min-w-16 cursor-pointer rounded-xl border-2 px-2 text-sm font-semibold tabular-nums whitespace-nowrap aria-pressed:border-bone ${recordTone(r)} border-transparent hover:border-line`}
      >
        {formatRecord(r)}
      </button>
    ) : (
      <span className="block text-center text-muted" aria-label="Not played">
        ·
      </span>
    );

  return (
    <div className="flex flex-col gap-4">
      <Link to="/" className="inline-flex min-h-11 items-center self-start text-soft">
        ← Your decks
      </Link>
      <h1 className="m-0 font-display text-[clamp(44px,7vw,88px)] font-extrabold leading-[0.95] tracking-tight">Results</h1>

      {every.length === 0 ? (
        <Panel>
          <p className="m-0 text-soft">No matches yet. Start a match or log a result on any deck's page, and your records with all your decks show up here together.</p>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <div role="group" aria-label="Period" className="flex flex-wrap gap-1.5">
              {PERIODS.map(([d, text]) => (
                <button key={text} type="button" aria-pressed={days === d} className={chip(days === d)} onClick={() => refilter(() => setDays(d))}>
                  {text}
                </button>
              ))}
            </div>
            {formats.length > 1 && (
              <div role="group" aria-label="Format" className="flex flex-wrap gap-1.5">
                {[undefined, ...formats].map((f) => (
                  <button key={f ?? 'all'} type="button" aria-pressed={format === f} className={chip(format === f)} onClick={() => refilter(() => setFormat(f))}>
                    {f ? formatName(f) : 'All formats'}
                  </button>
                ))}
              </div>
            )}
          </div>

          {matches.length === 0 ? (
            <Panel>
              <p className="m-0 text-soft">No matches to show for this choice.</p>
            </Panel>
          ) : (
            <>
              <Panel>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-display text-[34px] font-extrabold leading-tight tracking-tight sm:text-[44px]">{formatRecord(total)}</span>
                  {rate !== null && <span className="text-soft">{`${pct(rate)} of matches won${total.draws ? ', not counting draws' : ''}`}</span>}
                </div>
                {starts && (
                  <p className="m-0 mt-1 text-[13px] text-soft">
                    {`On the play ${formatRecord(starts.play)} · On the draw ${formatRecord(starts.draw)}`}
                    {starts.recorded < matches.length && <span className="text-muted">{` · from the ${starts.recorded} of ${matches.length} matches that say who started`}</span>}
                  </p>
                )}
                <GameSplit matches={matches} className="mt-1 text-[13px] text-soft" />
              </Panel>

              <Panel title="Your decks against theirs">
                <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
                  <table className="border-separate border-spacing-x-1.5 border-spacing-y-1 text-sm">
                    <thead>
                      <tr className="align-bottom text-[13px]">
                        <th scope="col" className="sticky left-0 z-10 bg-panel pr-2 text-left font-normal text-muted">
                          Against
                        </th>
                        {table.decks.length > 1 && (
                          <th scope="col" className="px-1 pb-1 font-normal text-muted">
                            All decks
                          </th>
                        )}
                        {table.decks.map((d) => (
                          <th key={d.id} scope="col" className="w-28 min-w-24 px-1 pb-1 font-semibold">
                            <Link to={`/decks/${d.id}`} className="line-clamp-3 text-bone no-underline [overflow-wrap:anywhere] hover:underline">
                              {d.name}
                            </Link>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row" className="sticky left-0 z-10 bg-panel pr-2 text-left font-semibold">
                          Everyone
                        </th>
                        {table.decks.length > 1 && <td className="p-0">{cell(total, {}, 'All decks against everyone')}</td>}
                        {table.decks.map((d) => (
                          <td key={d.id} className="p-0">
                            {cell(d.record, { deckId: d.id }, `${d.name} against everyone`)}
                          </td>
                        ))}
                      </tr>
                      {table.rows.map((r) => (
                        <tr key={r.opponent}>
                          <th scope="row" className="sticky left-0 z-10 w-40 min-w-28 max-w-40 bg-panel pr-2 text-left font-normal text-soft [overflow-wrap:anywhere]">
                            {r.opponent}
                          </th>
                          {table.decks.length > 1 && <td className="p-0">{cell(r.record, { opponent: r.opponent }, `All decks against ${r.opponent}`)}</td>}
                          {table.decks.map((d) => (
                            <td key={d.id} className="p-0">
                              {cell(r.cells.get(d.id), { deckId: d.id, opponent: r.opponent }, `${d.name} against ${r.opponent}`)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="m-0 mt-3 text-[12px] text-muted">Matches won and lost, then drawn if any. Choose a record to see its matches.</p>
              </Panel>

              <div ref={listTop} className="scroll-my-40">
                <Panel
                  title={title || 'Latest matches'}
                  action={
                    title && (
                      <Button variant="ghost" onClick={() => choose({})}>
                        Show all matches
                      </Button>
                    )
                  }
                >
                  {title && <GameSplit matches={picked} className="mb-3 text-[13px] text-soft" />}
                  <ul className="m-0 list-none p-0">
                    {(showAll ? picked : picked.slice(0, SHOWN)).map((m) => (
                      <li key={`${m.deckId}-${m.id}`} className="flex items-center gap-3 border-t border-line py-2.5">
                        <span className={`w-14 shrink-0 rounded-full py-1 text-center text-sm font-semibold tabular-nums ${tone[outcome(m)]}`} title={label[outcome(m)]}>
                          {`${m.won}–${m.lost}`}
                        </span>
                        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          <div className="text-[15px]">
                            <Link to={`/decks/${m.deckId}`} className="text-bone no-underline hover:underline">
                              {m.deckName}
                            </Link>
                            <span className="text-muted"> against </span>
                            {m.opponent}
                          </div>
                          <div className="text-[13px] text-muted">
                            {dateFormat.format(m.at)}
                            {m.start && ` · on the ${m.start}`}
                            {m.won > 0 && m.lost > 0 && m.gameOne && ` · ${m.gameOne === 'drawn' ? 'drew' : m.gameOne} game one`}
                          </div>
                          {m.note && <div className="text-[13px] text-soft">{m.note}</div>}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {picked.length > SHOWN && (
                    <Button variant="ghost" className="-ml-3 mt-1" onClick={() => setShowAll((a) => !a)}>
                      {showAll ? 'Show fewer' : `Show all ${picked.length}`}
                    </Button>
                  )}
                </Panel>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
