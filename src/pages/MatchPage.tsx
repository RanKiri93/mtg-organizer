// A match at a real table, followed on the phone beside you: life totals, then
// the sideboard plan between games, then the result into the deck's match log.
import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { Deck } from '../data/db';
import { saveMatch, useDeck, useDecks } from '../data/repo';
import { staleLines } from '../lib/guides';
import {
  changeLife,
  currentGame,
  endGame,
  guideFor,
  isDecided,
  lifeOf,
  lifeTrail,
  likelyResult,
  loadMatch,
  newMatch,
  nextStart,
  reopenGame,
  score,
  startGame,
  storeMatch,
  toResult,
  undoLife,
  type GameResult,
  type LiveMatch,
  type Start,
} from '../lib/liveMatch';
import { suggestOpponents } from '../lib/matches';
import { otherMatches } from '../lib/results';
import { ROUND_LENGTHS, clockEnd, loadClock, loadLength, storeClock, storeLength, type RoundLength } from '../lib/roundClock';
import { useRoundClock } from '../components/RoundClock';
import { Swaps } from '../components/deck/SideboardGuides';
import { Button, Panel, fieldClass } from '../components/ui';

const choice = (on: boolean) => `min-h-11 cursor-pointer rounded-full border px-4 text-[15px] ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;
const RESULTS: [GameResult, string][] = [
  ['won', 'I won'],
  ['lost', 'I lost'],
  ['drawn', 'Drawn'],
];
const STARTS: [Start, string][] = [
  ['play', 'On the play'],
  ['draw', 'On the draw'],
];
const LENGTHS: [1 | 3, string][] = [
  [3, 'Best of three'],
  [1, 'Best of one'],
];
const CLOCKS: [RoundLength, string][] = ROUND_LENGTHS.map((m) => [m, `${m} min`]);
/** Life totals that fit on one line on a phone. */
const TRAIL = 8;

/** Keeps the screen on while a match is going, where the device allows it. */
function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let left = false;
    // The lock is lost whenever the app goes to the background, so it's taken again on return.
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (left) void next.release();
        else lock = next;
      } catch {
        // Refused, on low battery for example: the screen just dims as usual.
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release();
    };
  }, [on]);
}

function Choices<T extends string | number>({ label, options, value, onPick }: { label: string; options: [T, string][]; value: T | undefined; onPick: (v: T) => void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <span id={id} className="mb-1.5 block text-[13px] text-muted">
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)} className={choice(value === v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function OpponentField({ deck, value, onChange }: { deck: Deck; value: string; onChange: (v: string) => void }) {
  const decks = useDecks();
  const suggestions = suggestOpponents(
    deck.sideboardGuides.map((g) => g.opponent),
    deck.matches ?? [],
    value,
    otherMatches(decks ?? [], deck),
  ).slice(0, 6);
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Opponent's deck, if you know it yet</span>
        <input className={fieldClass} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Living End" autoComplete="off" />
      </label>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((n) => (
            <button key={n} type="button" onClick={() => onChange(n)} className="min-h-9 cursor-pointer rounded-full border border-line bg-transparent px-3.5 text-[13px] text-soft hover:bg-raised">
              {n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Setup({ deck, onStart }: { deck: Deck; onStart: (m: LiveMatch, clock: number | undefined) => void }) {
  const [opponent, setOpponent] = useState('');
  const [bestOf, setBestOf] = useState<1 | 3>(3);
  const [start, setStart] = useState<Start>();
  const [length, setLength] = useState(() => loadLength());
  const begin = () => {
    const now = Date.now();
    storeLength(length);
    onStart(newMatch({ opponent, bestOf, start }, now), length && clockEnd(length, now));
  };
  return (
    <Panel title="New match">
      <div className="flex flex-col gap-5">
        <OpponentField deck={deck} value={opponent} onChange={setOpponent} />
        <Choices label="Match" options={LENGTHS} value={bestOf} onPick={setBestOf} />
        <Choices label="Game one (optional)" options={STARTS} value={start} onPick={(s) => setStart((cur) => (cur === s ? undefined : s))} />
        <Choices label="Round clock (optional)" options={CLOCKS} value={length} onPick={(l) => setLength((cur) => (cur === l ? undefined : l))} />
        <Button className="self-start" onClick={begin}>
          Start match
        </Button>
      </div>
    </Panel>
  );
}

function LifePad({ name, trail, onChange }: { name: string; trail: number[]; onChange: (delta: number) => void }) {
  const life = trail[trail.length - 1];
  const button = (delta: number, className: string) => (
    <button
      type="button"
      aria-label={`${name}: ${delta < 0 ? 'lose' : 'gain'} ${Math.abs(delta)} life`}
      onClick={() => onChange(delta)}
      className={`min-w-0 cursor-pointer touch-manipulation select-none rounded-2xl border-0 bg-raised font-semibold text-bone hover:bg-line active:bg-line ${className}`}
    >
      {`${delta < 0 ? '−' : '+'}${Math.abs(delta)}`}
    </button>
  );
  return (
    <section aria-label={name} className={`rounded-[var(--radius-panel)] p-3 ${life <= 0 ? 'bg-minus-bg' : 'bg-panel'}`}>
      <h2 className="m-0 mb-1 truncate text-center text-[14px] font-normal text-soft">{name}</h2>
      <div className="grid grid-cols-[1fr_110px_1fr] gap-2">
        <div className="flex flex-col gap-2">
          {button(-1, 'min-h-20 flex-1 text-3xl')}
          {button(-5, 'min-h-11 text-[15px]')}
        </div>
        <output className="flex items-center justify-center font-display text-[68px] font-extrabold leading-none tracking-tight tabular-nums">{life}</output>
        <div className="flex flex-col gap-2">
          {button(1, 'min-h-20 flex-1 text-3xl')}
          {button(5, 'min-h-11 text-[15px]')}
        </div>
      </div>
      {/* The newest totals are the ones that matter, so a long game drops its oldest. */}
      <p className="m-0 mt-2 min-h-5 truncate text-center text-[13px] tabular-nums text-muted">
        {trail.length > 1 && `${trail.length > TRAIL ? '… ' : ''}${trail.slice(-TRAIL).join(' → ')}`}
      </p>
    </section>
  );
}

/** The plan for the matchup, or a way to name it once you've seen what they're playing. */
function Plan({ deck, match, onOpponent }: { deck: Deck; match: LiveMatch; onOpponent: (v: string) => void }) {
  const guide = guideFor(deck.sideboardGuides, match.opponent);
  return (
    <Panel title="Sideboarding">
      <div className="flex flex-col gap-4">
        <OpponentField deck={deck} value={match.opponent} onChange={onOpponent} />
        {guide ? (
          <>
            {staleLines(guide, deck.main, deck.side).length > 0 && (
              <p className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">This plan asks for more copies than the deck has now, so check it against your cards.</p>
            )}
            <div className="grid grid-cols-2 gap-3 text-sm">
              <Swaps kind="in" entries={guide.in} />
              <Swaps kind="out" entries={guide.out} />
            </div>
            <p className="m-0 text-[13px] text-muted">Counted from your game one list.</p>
            {guide.notes && <p className="m-0 whitespace-pre-line text-sm text-soft">{guide.notes}</p>}
          </>
        ) : (
          <p className="m-0 text-sm text-soft">
            {deck.sideboardGuides.length ? 'Your plan shows up here when the name matches one of your matchups.' : 'This deck has no sideboard plans yet. You can write them on the deck page.'}
          </p>
        )}
      </div>
    </Panel>
  );
}

const resultText = { won: 'Won', lost: 'Lost', drawn: 'Drawn' };
const resultTone = { won: 'bg-plus-bg text-plus', lost: 'bg-minus-bg text-minus', drawn: 'bg-raised text-soft' };

function GamesPlayed({ match }: { match: LiveMatch }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[15px]">
      {match.games.map(
        (g, i) =>
          g.result && (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className={`w-16 rounded-full py-1 text-center text-sm font-semibold ${resultTone[g.result]}`}>{resultText[g.result]}</span>
              {`Game ${i + 1}`}
              <span className="text-[13px] text-muted">{[g.start && `on the ${g.start}`, g.changes.length > 0 && `life ${lifeOf(g, 'me')} to ${lifeOf(g, 'them')}`].filter(Boolean).join(' · ')}</span>
            </li>
          ),
      )}
    </ul>
  );
}

function Between({ deck, match, update, onEnd }: { deck: Deck; match: LiveMatch; update: (f: (m: LiveMatch) => LiveMatch) => void; onEnd: () => void }) {
  const [start, setStart] = useState(() => nextStart(match));
  const { won, lost } = score(match);
  const next = match.games.length + 1;
  return (
    <>
      <Panel title={`Before game ${next}`}>
        <div className="flex flex-col gap-5">
          <GamesPlayed match={match} />
          <Choices label={`Game ${next}`} options={STARTS} value={start} onPick={setStart} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => update((m) => startGame(m, start))}>{`Start game ${next}`}</Button>
            {won + lost > 0 && (
              <Button variant="ghost" onClick={onEnd}>
                {`End match at ${won}–${lost}`}
              </Button>
            )}
          </div>
        </div>
      </Panel>
      <Plan deck={deck} match={match} onOpponent={(opponent) => update((m) => ({ ...m, opponent }))} />
    </>
  );
}

function Finish({ deck, match, onOpponent, onSaved }: { deck: Deck; match: LiveMatch; onOpponent: (v: string) => void; onSaved: () => void }) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { won, lost } = score(match);
  const save = async () => {
    setSaving(true);
    setProblem(undefined);
    try {
      await saveMatch(deck.id, toResult(match, note));
      onSaved();
    } catch (e) {
      setProblem((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <Panel title={`${won > lost ? 'You won' : won < lost ? 'You lost' : 'Drawn'} ${won}–${lost}`}>
      <div className="flex flex-col gap-5">
        <GamesPlayed match={match} />
        <OpponentField deck={deck} value={match.opponent} onChange={onOpponent} />
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-muted">Note (optional)</span>
          <input className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What decided it?" autoComplete="off" />
        </label>
        <Button className="self-start" onClick={save} disabled={saving}>
          Save to match log
        </Button>
        {problem && (
          <p role="alert" className="m-0 text-sm text-minus">
            {problem}
          </p>
        )}
      </div>
    </Panel>
  );
}

function MatchView({ deck }: { deck: Deck }) {
  const navigate = useNavigate();
  const [match, setMatch] = useState(() => loadMatch(deck.id));
  /** Stopped before anyone had the games they need: time ran out, or someone conceded the match. */
  const [ended, setEnded] = useState(false);
  const [kept, setKept] = useState(true);
  useEffect(() => {
    if (match) setKept(storeMatch(deck.id, match));
  }, [deck.id, match]);
  useScreenOn(!!match);
  const [clock, setClock] = useState(() => (match ? loadClock(deck.id) : undefined));
  const changeClock = (endsAt: number | undefined) => {
    setClock(endsAt);
    storeClock(deck.id, endsAt);
  };
  const round = useRoundClock(clock, changeClock);

  const update = (f: (m: LiveMatch) => LiveMatch) => setMatch((m) => m && f(m));
  const setOpponent = (opponent: string) => update((m) => ({ ...m, opponent }));
  const game = match && currentGame(match);
  const likely = game && likelyResult(game);

  // Each step starts at its top: the buttons that lead to it are at the bottom.
  const step = match ? `${match.games.length}-${!!game}-${ended}` : 'setup';
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  const discard = () => {
    if (!confirm('Throw away this match without saving it?')) return;
    storeMatch(deck.id, undefined);
    changeClock(undefined);
    setMatch(undefined);
    setEnded(false);
  };

  return (
    <div className="mx-auto flex max-w-[640px] flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <Link to={`/decks/${deck.id}`} className="inline-flex min-h-11 min-w-0 items-center text-soft">
          <span className="truncate">{`← ${deck.name}`}</span>
        </Link>
        {match && round.button}
        {match && <span className="shrink-0 text-[15px] font-semibold tabular-nums">{`${game ? `Game ${match.games.length} · ` : ''}${score(match).won}–${score(match).lost}`}</span>}
      </div>
      {match && round.controls}
      <h1 className="sr-only">{match?.opponent.trim() ? `Match against ${match.opponent}` : 'Match'}</h1>
      {match && !kept && (
        <p role="alert" className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
          This browser can't store the match, so keep this page open until you've saved it.
        </p>
      )}

      {!match ? (
        <Setup
          deck={deck}
          onStart={(m, endsAt) => {
            changeClock(endsAt);
            setMatch(m);
          }}
        />
      ) : game ? (
        <>
          <LifePad name={match.opponent.trim() || 'Opponent'} trail={lifeTrail(game, 'them')} onChange={(d) => { const now = Date.now(); update((m) => changeLife(m, 'them', d, now)); }} />
          <LifePad name="You" trail={lifeTrail(game, 'me')} onChange={(d) => { const now = Date.now(); update((m) => changeLife(m, 'me', d, now)); }} />
          <div role="group" aria-label="How the game ended" className="grid grid-cols-3 gap-2">
            {RESULTS.map(([r, label]) => (
              <Button key={r} variant={likely === r ? 'solid' : 'outline'} className="px-2" onClick={() => update((m) => endGame(m, r))}>
                {label}
              </Button>
            ))}
          </div>
        </>
      ) : ended || isDecided(match) ? (
        <Finish
          deck={deck}
          match={match}
          onOpponent={setOpponent}
          onSaved={() => {
            storeMatch(deck.id, undefined);
            changeClock(undefined);
            navigate(`/decks/${deck.id}`, { replace: true });
          }}
        />
      ) : (
        <Between key={match.games.length} deck={deck} match={match} update={update} onEnd={() => setEnded(true)} />
      )}

      {match && (
        <div className="flex flex-wrap justify-between gap-x-2">
          {game ? (
            <Button variant="ghost" disabled={!game.changes.length} onClick={() => update(undoLife)}>
              Undo life change
            </Button>
          ) : ended ? (
            <Button variant="ghost" onClick={() => setEnded(false)}>
              Keep playing
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => update(reopenGame)}>
              {`Back to game ${match.games.length}`}
            </Button>
          )}
          <Button variant="ghost" className="text-minus" onClick={discard}>
            Discard match
          </Button>
        </div>
      )}
    </div>
  );
}

export function MatchPage() {
  const { id } = useParams();
  const deck = useDeck(id);
  if (deck === undefined) return null;
  if (deck === null)
    return (
      <p className="text-soft">
        That deck doesn't exist. <Link to="/">Back to your decks</Link>
      </p>
    );
  return <MatchView key={deck.id} deck={deck} />;
}
