import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useParams } from 'react-router';
import { LayoutGroup } from 'motion/react';
import { ensureCards, useDeck, useDecks } from '../data/repo';
import { db as database, type Deck } from '../data/db';
import { cardKey, type Card } from '../lib/scryfall';
import type { ResolvedEntry } from '../lib/stats';
import {
  addCounters,
  bottom,
  cardsOf,
  checkDeaths,
  damage,
  declareAttackers,
  declareBlocks,
  draw,
  endTurn,
  enterBattlefield,
  isCreature,
  isLandCard,
  keepHand,
  moveCard,
  mulligan,
  newGame,
  playLand,
  resolveCombat,
  resolveSpell,
  setLife,
  tap,
  addLog,
  createToken,
  shuffleLibrary,
  putOnTop,
  putOnBottom,
  type CardDb,
  type GameState,
  type GCard,
  type Side,
} from '../lib/game/engine';
import { applyAction, badReferences, describe, warnings, type AiAction, type Window } from '../lib/game/actions';
import { MODELS, errorMessage, requestMove, systemPrompt, type ClaudeSettings, type Effort, type ModelId } from '../lib/game/claude';
import { gameDeck, loadGame, storeGame, type GameDeck, type KeptGame } from '../lib/game/keptGame';
import { loadSettings, saveSettings } from '../lib/claudeShared';
import { Button, Panel, fieldClass } from '../components/ui';
import { CardSheet, GameCard, LifeBox, Row, type SheetAction } from '../components/versus/Board';
import { Proposal, type AiStatus } from '../components/versus/Proposal';
import { colorShares, deckThemeVars } from '../components/deck/palette';

/** Moves Claude may make in each kind of decision. */
const ALLOWED: Record<Window, AiAction['type'][]> = {
  main: ['play_land', 'cast_spell', 'use_ability', 'attack', 'pass'],
  block: ['block', 'pass'],
  respond: ['cast_spell', 'use_ability', 'pass'],
  resolve: ['arrange'],
};

/** Can Claude plausibly respond to a spell right now? Saves a request when it obviously can't. */
function canRespond(g: GameState, db: CardDb): boolean {
  const untapped = cardsOf(g, 'ai', 'battlefield').filter((c) => !c.tapped && isLandCard(c, db)).length;
  return cardsOf(g, 'ai', 'hand').some((c) => {
    const info = db.get(c.name);
    return !!info && (/Instant/.test(info.typeLine) || /\bFlash\b/.test(info.oracleText)) && info.cmc <= untapped;
  });
}

const resolveStack = (g: GameState, db: CardDb) => cardsOf(g, 'you', 'stack').reduce((s, c) => resolveSpell(s, c.id, db), g);

function Setup({ deck, onStart, onResume }: { deck: Deck; onStart: (opponent: Deck, settings: ClaudeSettings, first: Side) => void; onResume: (kept: KeptGame, settings: ClaudeSettings) => void }) {
  const decks = useDecks();
  const [kept] = useState(() => loadGame(deck.id));
  const [settings, setSettings] = useState(loadSettings);
  const [opponentId, setOpponentId] = useState<string>('');
  const [first, setFirst] = useState<'random' | Side>('random');
  const opponents = decks ?? [];
  // Default to another of your decks; the mirror is there too.
  const chosen = opponentId || opponents.find((d) => d.id !== deck.id)?.id || deck.id;
  const opponent = opponents.find((d) => d.id === chosen);
  const chip = (on: boolean) => `min-h-10 cursor-pointer rounded-full border px-4 text-sm ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;

  const start = () => {
    saveSettings(settings);
    if (opponent) onStart(opponent, { ...settings, apiKey: settings.apiKey.trim() }, first === 'random' ? (Math.random() < 0.5 ? 'you' : 'ai') : first);
  };

  const resume = () => {
    if (!kept) return;
    saveSettings(settings);
    onResume(kept, { ...settings, apiKey: settings.apiKey.trim() });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="mt-2">
        <Link to={`/decks/${deck.id}`} className="text-[15px] text-soft">
          ← {deck.name}
        </Link>
        <h1 className="m-0 mt-1 font-display text-[clamp(36px,6vw,64px)] font-extrabold leading-none tracking-tight">Play against Claude</h1>
        <p className="m-0 mt-2 max-w-[640px] text-soft">
          Claude plays a deck of yours and proposes each move. You accept it, or decline it with a reason that Claude keeps as a ruling for the rest of the game. The app shuffles, draws and deals
          combat damage; everything else is on the honor system.
        </p>
      </div>
      {kept && (
        <section aria-label="Unfinished game" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[var(--radius-panel)] bg-raised px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="m-0 font-display text-[22px] font-semibold">{`Unfinished game vs ${kept.opponent.name}`}</h2>
            <p className="m-0 mt-1 text-[15px] text-soft">
              {`${kept.game.phase === 'mulligan' ? 'Opening hands' : `Turn ${kept.game.turn}`} · You ${kept.game.players.you.life}, Claude ${kept.game.players.ai.life} · $${kept.spent.toFixed(2)} spent`}
            </p>
            <p className="m-0 mt-1 text-[13px] text-muted">{settings.apiKey.trim() ? 'Starting a new game replaces it.' : 'Enter your API key below to go on.'}</p>
          </div>
          <Button onClick={resume} disabled={!settings.apiKey.trim()}>
            Resume game
          </Button>
        </section>
      )}
      <div className="flex flex-wrap gap-4">
        <Panel title="Match" className="flex-[1_1_360px]">
          <div className="flex flex-col gap-5">
            <div>
              <div className="mb-1.5 text-[13px] text-muted">You play</div>
              <div className="font-semibold">{deck.name}</div>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">Claude plays</span>
              <select className={`${fieldClass} cursor-pointer`} value={chosen} onChange={(e) => setOpponentId(e.target.value)}>
                {opponents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id === deck.id ? `${d.name} (mirror)` : d.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 text-[13px] text-muted">On the play</legend>
              <div className="flex flex-wrap gap-1.5">
                {(['random', 'you', 'ai'] as const).map((f) => (
                  <button key={f} type="button" aria-pressed={first === f} className={chip(first === f)} onClick={() => setFirst(f)}>
                    {f === 'random' ? 'Coin flip' : f === 'you' ? 'Me' : 'Claude'}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </Panel>
        <Panel title="Claude" className="flex-[1_1_360px]">
          <div className="flex flex-col gap-5">
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">Anthropic API key</span>
              <input type="password" autoComplete="off" className={fieldClass} placeholder="sk-ant-…" value={settings.apiKey} onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })} />
              <span className="mt-1.5 block text-[12px] text-muted">Saved only in this browser and sent only to Anthropic. Use a key with a spending limit.</span>
            </label>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 text-[13px] text-muted">Model</legend>
              <div className="flex flex-col gap-1.5">
                {MODELS.map((m) => (
                  <label key={m.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 ${settings.model === m.id ? 'border-bone bg-raised' : 'border-line hover:bg-raised/60'}`}>
                    <input type="radio" name="model" className="accent-[var(--deck-accent)]" checked={settings.model === m.id} onChange={() => setSettings({ ...settings, model: m.id as ModelId })} />
                    <span className="flex-1 text-sm font-semibold">{m.label}</span>
                    <span className="text-[12px] text-muted">{m.note}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 text-[13px] text-muted">How hard Claude thinks</legend>
              <div className="flex flex-wrap gap-1.5">
                {(['low', 'medium', 'high'] as Effort[]).map((e) => (
                  <button key={e} type="button" aria-pressed={settings.effort === e} className={chip(settings.effort === e)} onClick={() => setSettings({ ...settings, effort: e })}>
                    {e[0].toUpperCase() + e.slice(1)}
                  </button>
                ))}
              </div>
              <span className="mt-1.5 block text-[12px] text-muted">Higher is slower and costs more per move. The running cost is shown during the game.</span>
            </fieldset>
          </div>
        </Panel>
      </div>
      <div>
        <Button variant={kept ? 'outline' : 'solid'} onClick={start} disabled={!settings.apiKey.trim() || !opponent}>
          Shuffle up
        </Button>
      </div>
    </div>
  );
}

/** Your library tools: search for a card (fetch lands, tutors) and make tokens. */
function LibraryTools({ game, db, onChange }: { game: GameState; db: CardDb; onChange: (g: GameState) => void }) {
  const names = [...new Set(cardsOf(game, 'you', 'library').map((c) => c.name))].sort();
  const [pick, setPick] = useState('');
  const [token, setToken] = useState({ name: 'Soldier', power: '1', toughness: '1' });
  const name = pick || names[0] || '';
  const [reveal, setReveal] = useState(false);
  const fetch = (zone: 'hand' | 'battlefield' | 'top', tapped = false) => {
    const card = cardsOf(game, 'you', 'library').find((c) => c.name === name);
    if (!card) return;
    let g: GameState;
    if (zone === 'top') g = putOnTop(shuffleLibrary(game, 'you'), card.id);
    else g = shuffleLibrary(zone === 'battlefield' ? enterBattlefield(game, card.id, db, tapped) : moveCard(game, card.id, 'hand'), 'you');
    // Cards put onto the battlefield are public anyway; others are named only when revealed.
    const shown = zone === 'battlefield' || reveal;
    const where = zone === 'battlefield' ? `onto the battlefield${tapped ? ' tapped' : ''}` : zone === 'top' ? 'on top of the library' : 'into the hand';
    g = addLog(g, 'you', shown ? `searches the library${zone === 'battlefield' ? '' : `, reveals ${name}`} and puts ${zone === 'battlefield' ? name + ' ' : 'it '}${where}.` : `searches the library and puts a card ${where}.`);
    onChange(g);
  };
  const small = 'min-h-9 cursor-pointer rounded-full border border-line bg-transparent px-3 text-[13px] text-soft hover:bg-raised hover:text-bone';
  // Scry, surveil, impulse draw: you look at the top card privately; Claude sees it only if it goes to the graveyard or exile.
  const top = cardsOf(game, 'you', 'library')[0];
  const topTo = (where: 'bottom' | 'graveyard' | 'exile') => {
    if (!top) return;
    const g =
      where === 'bottom'
        ? addLog(putOnBottom(game, top.id), 'you', 'puts the top card of the library on the bottom.')
        : addLog(moveCard(game, top.id, where), 'you', where === 'exile' ? `exiles ${top.name} from the top of the library.` : `puts ${top.name} from the top of the library into the graveyard.`);
    onChange(g);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <details className="relative">
        <summary className={`${small} inline-flex list-none items-center`}>Top card</summary>
        <div className="absolute bottom-full left-0 z-30 mb-2 flex w-[min(300px,80vw)] flex-col gap-2 rounded-2xl border border-line bg-raised p-3 shadow-2xl">
          {top ? (
            <>
              <span className="text-[15px]">
                <span className="text-muted">Top of your library: </span>
                {top.name}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={small} onClick={() => topTo('bottom')}>
                  To bottom
                </button>
                <button type="button" className={small} onClick={() => topTo('graveyard')}>
                  To graveyard
                </button>
                <button type="button" className={small} onClick={() => topTo('exile')}>
                  Exile
                </button>
              </div>
              <span className="text-[12px] text-muted">For scry, surveil and "exile the top card" effects. Only you see the card unless it goes to the graveyard or exile.</span>
            </>
          ) : (
            <span className="text-[13px] text-muted">Your library is empty.</span>
          )}
        </div>
      </details>
      <details className="group relative">
        <summary className={`${small} inline-flex list-none items-center`}>Search library</summary>
        <div className="absolute bottom-full left-0 z-30 mb-2 flex w-[min(320px,80vw)] flex-col gap-2 rounded-2xl border border-line bg-raised p-3 shadow-2xl">
          <select aria-label="Card to find" className={`${fieldClass} cursor-pointer`} value={name} onChange={(e) => setPick(e.target.value)}>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={small} onClick={() => fetch('battlefield')}>
              Onto battlefield
            </button>
            <button type="button" className={small} onClick={() => fetch('battlefield', true)}>
              Tapped
            </button>
            <button type="button" className={small} onClick={() => fetch('hand')}>
              To hand
            </button>
            <button type="button" className={small} onClick={() => fetch('top')}>
              On top
            </button>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-soft">
            <input type="checkbox" className="size-4 accent-[var(--deck-accent)]" checked={reveal} onChange={(e) => setReveal(e.target.checked)} />
            Reveal it (Claude sees which card)
          </label>
          <span className="text-[12px] text-muted">Your library is shuffled first; "On top" then puts the card on top.</span>
        </div>
      </details>
      <details className="relative">
        <summary className={`${small} inline-flex list-none items-center`}>Create token</summary>
        <div className="absolute bottom-full left-0 z-30 mb-2 flex w-[min(300px,80vw)] flex-col gap-2 rounded-2xl border border-line bg-raised p-3 shadow-2xl">
          <input aria-label="Token name" className={fieldClass} value={token.name} onChange={(e) => setToken({ ...token, name: e.target.value })} />
          <div className="flex items-center gap-2">
            <input aria-label="Power" inputMode="numeric" className={`${fieldClass} w-16`} value={token.power} onChange={(e) => setToken({ ...token, power: e.target.value.replace(/[^\d]/g, '') })} />
            <span className="text-muted">/</span>
            <input aria-label="Toughness" inputMode="numeric" className={`${fieldClass} w-16`} value={token.toughness} onChange={(e) => setToken({ ...token, toughness: e.target.value.replace(/[^\d]/g, '') })} />
            <button
              type="button"
              className={small}
              onClick={() => onChange(addLog(createToken(game, 'you', { name: token.name || 'Token', power: Number(token.power) || 0, toughness: Number(token.toughness) || 0, type: 'Token Creature' }), 'you', `creates a ${token.power}/${token.toughness} ${token.name} token.`))}
            >
              Create
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}

function Game({ deck, opponent, settings, first, kept, onNewGame }: { deck: GameDeck; opponent: GameDeck; settings: ClaudeSettings; first: Side; /** An unfinished game to go on with, instead of dealing a new one. */ kept?: KeptGame; onNewGame: () => void }) {
  const [cardDb, setCardDb] = useState<CardDb | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [game, setGameState] = useState<GameState | null>(null);
  const [past, setPast] = useState<GameState[]>(kept?.past ?? []);
  const [ai, setAi] = useState<AiStatus>({ kind: 'idle' });
  const [spent, setSpent] = useState(kept?.spent ?? 0);
  const [moves, setMoves] = useState(kept?.moves ?? 0);
  const [selected, setSelected] = useState<string | null>(null);
  const [attackers, setAttackers] = useState<string[] | null>(null);
  const [blocks, setBlocks] = useState<Record<string, string>>({});
  const [autoAccept, setAutoAccept] = useState(kept?.autoAccept ?? false);
  /** False when the browser wouldn't store the game, so leaving would lose it. */
  const [stored, setStored] = useState(true);
  const [proposalKey, setProposalKey] = useState(0);
  const gameRef = useRef<GameState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = useRef(false);
  /** The decision Claude was in when a "look" effect paused it; it carries on after the arrange move. */
  const resumeRef = useRef<Window | null>(kept?.resume ?? null);
  /** The decision Claude still owed when a resumed game was left: asked again once the table is back. */
  const owedRef = useRef<Window | null>(null);

  // Cards for both decks, then the opening hands, or the table as it was left.
  useEffect(() => {
    let live = true;
    (async () => {
      const names = [...new Set([...deck.main, ...opponent.main].map((e) => e.name))];
      const missing = await ensureCards(names);
      const cards = await database.cards.bulkGet(names.map(cardKey));
      const map: CardDb = new Map();
      names.forEach((n, i) => cards[i] && map.set(n, cards[i] as Card));
      if (!live) return;
      if (missing.length) setLoadError(`Scryfall doesn't recognise: ${missing.join(', ')}`);
      const resolve = (d: GameDeck): ResolvedEntry[] => d.main.filter((e) => map.has(e.name) && e.quantity > 0).map((e) => ({ ...e, card: map.get(e.name) }));
      setCardDb(map);
      const g = kept?.game ?? newGame(resolve(deck), resolve(opponent), map, first);
      if (kept?.waiting?.proposal) setAi({ kind: 'proposal', window: kept.waiting.window, ...kept.waiting.proposal });
      else owedRef.current = kept?.waiting?.window ?? null;
      gameRef.current = g;
      setGameState(g);
    })().catch((e: Error) => live && setLoadError(e.message));
    return () => {
      live = false;
      abortRef.current?.abort();
    };
  }, [deck, opponent, first, kept]);

  const system = useMemo(() => (cardDb ? systemPrompt(opponent.name, opponent.main, cardDb) : ''), [cardDb, opponent]);
  // Your deck's colors theme the table, like on the deck page.
  const theme = useMemo(() => (cardDb ? deckThemeVars(colorShares(deck.main.map((e) => ({ ...e, card: cardDb.get(e.name) })))) : {}), [cardDb, deck]);

  /** Replace the game state, keeping the old one for undo. */
  const commit = useCallback((next: GameState, undoable = true) => {
    const prev = gameRef.current;
    if (undoable && prev) setPast((p) => [...p.slice(-60), prev]);
    gameRef.current = next;
    setGameState(next);
  }, []);

  const finish = useCallback(
    (window: Window, action: AiAction | null) => {
      const db = cardDb!;
      let g = gameRef.current!;
      if (action) g = applyAction(g, action, db);
      if (window === 'resolve') {
        // Skipped: drop the choice and leave the cards where they are.
        if (!action) g = { ...g, pending: undefined };
        const resume = resumeRef.current;
        resumeRef.current = null;
        if (resume === 'respond') g = resolveStack(g, db);
      } else if (g.pending) {
        // Claude has to see cards before this finishes; the rest of the decision waits for its arrange move.
        resumeRef.current = window;
      } else if (window === 'main') {
        if (!action || action.type === 'pass') g = endTurn(g);
        else if (action.type === 'attack' && !action.attacker_ids.length) g = { ...g, phase: 'main2' };
      } else if (window === 'block') {
        if (!action || action.type === 'pass') g = declareBlocks(g, []);
        g = resolveCombat(g, db);
      } else {
        g = resolveStack(g, db);
      }
      commit(g);
      setAi({ kind: 'idle' });
    },
    [cardDb, commit],
  );

  const ask = useCallback(
    async (window: Window, feedback?: string, attempt = 1): Promise<void> => {
      const db = cardDb!;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      busy.current = true;
      setAi({ kind: 'thinking', window, attempt });
      try {
        const g = gameRef.current!;
        const r = await requestMove({ settings, system, game: g, db, window, feedback, signal: ctrl.signal });
        // Clear before anything below can hand control back to the turn loop.
        if (abortRef.current === ctrl) busy.current = false;
        setSpent((s) => s + r.usage.cost);
        setMoves((m) => m + 1);
        if (!r.action) {
          if (attempt < 3) return ask(window, `${r.problem} Reply with exactly one tool call.`, attempt + 1);
          setAi({ kind: 'error', window, message: r.problem ?? 'No move came back.' });
          return;
        }
        const action = r.action;
        const problems = badReferences(g, action);
        if (!ALLOWED[window].includes(action.type)) problems.push(`${action.type} isn't possible right now; choose one of: ${ALLOWED[window].join(', ')}`);
        if (problems.length) {
          if (attempt < 3) return ask(window, `Your previous move couldn't be used: ${problems.join('; ')}. Use the ids from the board above.`, attempt + 1);
          setAi({ kind: 'error', window, message: `Claude keeps proposing moves that don't fit the board (${problems[0]}).` });
          return;
        }
        if (action.plan) {
          const next = { ...gameRef.current!, aiPlan: action.plan.slice(0, 400) };
          gameRef.current = next;
          setGameState(next);
        }
        const warns = warnings(g, action, db, window);
        if (autoAccept && !warns.length) finish(window, action);
        else {
          setProposalKey((k) => k + 1);
          setAi({ kind: 'proposal', window, action, warnings: warns });
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        busy.current = false;
        setAi({ kind: 'error', window, message: errorMessage(e) });
      }
    },
    [cardDb, settings, system, autoAccept, finish],
  );

  // Keeps the game on this device after every change, until someone wins.
  useEffect(() => {
    if (!game) return;
    if (game.winner) {
      storeGame(deck.id, undefined);
      return;
    }
    const window = ai.kind === 'idle' ? owedRef.current : ai.window;
    setStored(
      storeGame(deck.id, {
        deck: gameDeck(deck),
        opponent: gameDeck(opponent),
        game,
        past,
        ...(window && { waiting: { window, ...(ai.kind === 'proposal' && { proposal: { action: ai.action, warnings: ai.warnings } }) } }),
        ...(resumeRef.current && { resume: resumeRef.current }),
        spent,
        moves,
        autoAccept,
        at: Date.now(),
      }),
    );
  }, [game, past, ai, spent, moves, autoAccept, deck, opponent]);

  // Claude's main phases: keep asking for moves until it passes or attacks.
  useEffect(() => {
    if (!game || !cardDb || game.winner || ai.kind !== 'idle' || busy.current) return;
    if (owedRef.current) {
      const window = owedRef.current;
      owedRef.current = null;
      void ask(window);
      return;
    }
    // Finishing a "look" effect comes first, on either player's turn.
    if (game.pending) {
      void ask('resolve');
      return;
    }
    if (game.active === 'ai' && (game.phase === 'main1' || game.phase === 'main2')) void ask('main');
  }, [game, cardDb, ai.kind, ask]);

  if (loadError && !game) return <p className="text-minus">{loadError}</p>;
  if (!game || !cardDb) return <p className="text-muted">Shuffling both decks…</p>;
  const db = cardDb;

  const yourTurn = game.active === 'you' && ai.kind === 'idle' && !game.winner;
  const mulliganing = game.phase === 'mulligan';
  const toBottom = game.players.you.mulligans - (7 - cardsOf(game, 'you', 'hand').length);
  const blocking = game.phase === 'combat' && game.active === 'ai' && ai.kind === 'idle';
  const card = (id: string | null) => (id ? game.cards.find((c) => c.id === id) ?? null : null);
  const sel = card(selected);
  const do_ = (next: GameState) => {
    commit(next);
    setSelected(null);
  };

  const cast = (c: GCard) => {
    let g = moveCard(game, c.id, 'stack');
    g = addLog(g, 'you', `casts ${c.name}.`);
    setSelected(null);
    if (canRespond(g, db)) {
      commit(g);
      void ask('respond');
    } else commit(resolveStack(g, db));
  };

  const confirmAttack = () => {
    if (!attackers?.length) {
      setAttackers(null);
      return;
    }
    const g = declareAttackers(game, attackers);
    setAttackers(null);
    const canBlock = cardsOf(g, 'ai', 'battlefield').some((c) => isCreature(c, db) && !c.tapped);
    if (canBlock) {
      commit(g);
      void ask('block');
    } else commit(resolveCombat(declareBlocks(g, []), db));
  };

  const confirmBlocks = () => {
    const g = declareBlocks(game, Object.entries(blocks).map(([blocker, attacker]) => ({ blocker, attacker })));
    setBlocks({});
    commit(resolveCombat(g, db));
  };

  const decline = (reason: string, remember: boolean) => {
    if (ai.kind !== 'proposal') return;
    const what = describe(game, ai.action);
    if (reason && remember) commit({ ...game, rulings: [...game.rulings, reason] }, false);
    commit(addLog(gameRef.current!, 'you', `declines Claude's move (${what})${reason ? `: ${reason}` : '.'}`), false);
    void ask(ai.window, `Your opponent declined your move "${what}". ${reason ? `Reason: ${reason}` : 'No reason given: choose a different move.'}`);
  };

  const skip = () => {
    if (ai.kind === 'idle') return;
    abortRef.current?.abort();
    busy.current = false;
    finish(ai.window, null);
  };

  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    abortRef.current?.abort();
    busy.current = false;
    setPast((p) => p.slice(0, -1));
    resumeRef.current = null;
    gameRef.current = prev;
    setGameState(prev);
    setAi({ kind: 'idle' });
    setSelected(null);
  };

  // What you can do with the selected card.
  const actions: SheetAction[] = [];
  if (sel) {
    const mine = sel.owner === 'you';
    if (mine && sel.zone === 'hand') {
      if (mulliganing) {
        if (toBottom > 0) actions.push({ label: 'Put on the bottom', primary: true, onClick: () => do_(bottom(game, sel.id)) });
      } else if (isLandCard(sel, db)) {
        actions.push({ label: 'Play land', primary: true, onClick: () => do_(playLand(game, sel.id, db)) });
        actions.push({ label: 'Play tapped', onClick: () => do_(playLand(game, sel.id, db, true)) });
      } else actions.push({ label: 'Cast', primary: true, onClick: () => cast(sel) });
      if (!mulliganing) {
        actions.push({ label: 'Put onto battlefield', onClick: () => do_(enterBattlefield(game, sel.id, db)) });
        actions.push({ label: 'Discard', onClick: () => do_(moveCard(game, sel.id, 'graveyard')) });
        actions.push({ label: 'Put on top of library', onClick: () => do_(addLog(putOnTop(game, sel.id), 'you', 'puts a card from hand on top of the library.')) });
        actions.push({ label: 'Put on bottom of library', onClick: () => do_(addLog(putOnBottom(game, sel.id), 'you', 'puts a card from hand on the bottom of the library.')) });
        actions.push({ label: 'Exile', onClick: () => do_(addLog(moveCard(game, sel.id, 'exile'), 'you', `exiles ${sel.name} from hand.`)) });
      }
    }
    if (sel.zone === 'stack') {
      actions.push({ label: 'Resolve now', primary: true, onClick: () => do_(resolveSpell(game, sel.id, db)) });
      // Countered, or moved by an effect (Memory Lapse, Remand, flashback exile).
      actions.push({ label: 'Countered: to graveyard', onClick: () => do_(addLog(moveCard(game, sel.id, 'graveyard'), 'you', `${sel.name} is countered.`)) });
      actions.push({ label: 'Exile', onClick: () => do_(addLog(moveCard(game, sel.id, 'exile'), 'you', `exiles ${sel.name} from the stack.`)) });
      actions.push({ label: 'Return to hand', onClick: () => do_(addLog(moveCard(game, sel.id, 'hand'), 'you', `returns ${sel.name} to hand.`)) });
      actions.push({ label: 'Top of library', onClick: () => do_(addLog(putOnTop(game, sel.id), 'you', `puts ${sel.name} on top of its owner's library.`)) });
      actions.push({ label: 'Bottom of library', onClick: () => do_(addLog(putOnBottom(game, sel.id), 'you', `puts ${sel.name} on the bottom of its owner's library.`)) });
    }
    if (sel.zone === 'battlefield') {
      if (attackers && mine && isCreature(sel, db))
        actions.push(
          attackers.includes(sel.id)
            ? { label: 'Remove from attack', primary: true, onClick: () => (setAttackers(attackers.filter((x) => x !== sel.id)), setSelected(null)) }
            : { label: 'Attack with it', primary: true, onClick: () => (setAttackers([...attackers, sel.id]), setSelected(null)) },
        );
      if (blocking && mine && isCreature(sel, db) && !sel.tapped) {
        for (const a of game.cards.filter((c) => c.attacking))
          actions.push({ label: blocks[sel.id] === a.id ? `Stop blocking ${a.name}` : `Block ${a.name}`, primary: true, onClick: () => (setBlocks(({ [sel.id]: cur, ...rest }) => (cur === a.id ? rest : { ...rest, [sel.id]: a.id })), setSelected(null)) });
      }
      actions.push({ label: sel.tapped ? 'Untap' : 'Tap', onClick: () => do_(tap(game, sel.id, !sel.tapped)) });
      actions.push({ label: '1 damage', onClick: () => do_(damage(game, sel.id, 1, db)) });
      actions.push({ label: '+1 counter', onClick: () => do_(checkDeaths(addCounters(game, sel.id, 1), db)) });
      actions.push({ label: '−1 counter', onClick: () => do_(checkDeaths(addCounters(game, sel.id, -1), db)) });
      actions.push({ label: mine ? 'To graveyard' : 'Destroy', onClick: () => do_(addLog(moveCard(game, sel.id, 'graveyard'), 'you', `puts ${sel.name} into the graveyard.`)) });
      actions.push({ label: 'Exile', onClick: () => do_(addLog(moveCard(game, sel.id, 'exile'), 'you', `exiles ${sel.name}.`)) });
      actions.push({ label: 'Return to hand', onClick: () => do_(addLog(moveCard(game, sel.id, 'hand'), 'you', `returns ${sel.name} to its owner's hand.`)) });
      actions.push({ label: 'Top of library', onClick: () => do_(addLog(putOnTop(game, sel.id), 'you', `puts ${sel.name} on top of its owner's library.`)) });
      actions.push({ label: 'Bottom of library', onClick: () => do_(addLog(putOnBottom(game, sel.id), 'you', `puts ${sel.name} on the bottom of its owner's library.`)) });
    }
    if (sel.zone === 'graveyard' || sel.zone === 'exile') {
      if (mine) actions.push({ label: 'Return to hand', onClick: () => do_(moveCard(game, sel.id, 'hand')) });
      actions.push({ label: 'Put onto battlefield', onClick: () => do_(enterBattlefield(game, sel.id, db)) });
      actions.push({ label: sel.zone === 'graveyard' ? 'Exile' : 'To graveyard', onClick: () => do_(addLog(moveCard(game, sel.id, sel.zone === 'graveyard' ? 'exile' : 'graveyard'), 'you', sel.zone === 'graveyard' ? `exiles ${sel.name} from a graveyard.` : `puts ${sel.name} from exile into the graveyard.`)) });
      actions.push({ label: 'Top of library', onClick: () => do_(addLog(putOnTop(game, sel.id), 'you', `puts ${sel.name} on top of its owner's library.`)) });
      actions.push({ label: 'Bottom of library', onClick: () => do_(addLog(putOnBottom(game, sel.id), 'you', `puts ${sel.name} on the bottom of its owner's library.`)) });
    }
  }

  const zone = (side: Side, z: GCard['zone']) => cardsOf(game, side, z);
  const lands = (side: Side) => zone(side, 'battlefield').filter((c) => isLandCard(c, db));
  const others = (side: Side) => zone(side, 'battlefield').filter((c) => !isLandCard(c, db));
  const tile = (c: GCard, size?: 'sm' | 'md' | 'lg') => (
    <GameCard key={c.id} card={{ ...c, attacking: c.attacking || !!attackers?.includes(c.id), blocking: c.blocking ?? blocks[c.id] }} db={db} size={size} selected={selected === c.id} onClick={() => setSelected(selected === c.id ? null : c.id)} />
  );
  const model = MODELS.find((m) => m.id === settings.model)!;

  return (
    <LayoutGroup>
      <div className="flex flex-col gap-3 pb-40" style={theme as CSSProperties}>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link to={`/decks/${deck.id}`} className="text-[15px] text-soft">
              ← {deck.name}
            </Link>
            <h1 className="m-0 mt-1 font-display text-[clamp(30px,5vw,52px)] font-extrabold leading-none tracking-tight">{`vs Claude · ${opponent.name}`}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-panel px-3 py-2 text-[13px] text-soft" title={`${moves} requests to ${model.label}`}>{`${model.label.replace('Claude ', '')} · $${spent.toFixed(2)}`}</span>
            <Button variant="ghost" onClick={undo} disabled={!past.length}>
              Undo
            </Button>
            <Button variant="ghost" onClick={onNewGame}>
              New game
            </Button>
          </div>
        </div>

        {!stored && !game.winner && (
          <p role="status" className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
            This browser couldn't save the game. It will be lost if you leave this page.
          </p>
        )}

        {game.winner && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] bg-[color-mix(in_oklab,var(--deck-accent)_20%,var(--color-panel))] px-5 py-4">
            <span className="font-display text-2xl font-extrabold">{game.winner === 'you' ? 'You win.' : 'Claude wins.'}</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={undo}>
                Undo last move
              </Button>
              <Button onClick={onNewGame}>New game</Button>
            </div>
          </div>
        )}

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-3">
            {/* Claude's side */}
            <section className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-panel/60 p-3 sm:p-4" aria-label="Claude's side">
              <div className="flex flex-wrap items-center gap-2">
                <LifeBox label="Claude" life={game.players.ai.life} onChange={(n) => commit(setLife(game, 'ai', n))} accent={game.active === 'ai'} />
                <span className="text-[13px] text-muted">{`Hand ${zone('ai', 'hand').length} · Library ${zone('ai', 'library').length}`}</span>
                <span className="ml-auto flex gap-1">
                  {zone('ai', 'hand').map((c) => (
                    <GameCard key={c.id} card={c} db={db} size="sm" faceDown />
                  ))}
                </span>
              </div>
              <Row label="Lands" empty={!lands('ai').length}>
                {lands('ai').map((c) => tile(c, 'sm'))}
              </Row>
              <Row label="Battlefield" empty={!others('ai').length}>
                {others('ai').map((c) => tile(c))}
              </Row>
            </section>

            {/* The middle: whose turn, Claude's proposal, your combat controls. */}
            <div className="flex flex-col gap-3">
              {ai.kind !== 'idle' && <Proposal key={proposalKey} status={ai} game={game} onAccept={() => ai.kind === 'proposal' && finish(ai.window, ai.action)} onDecline={decline} onRetry={() => void ask(ai.window)} onSkip={skip} />}
              {zone('you', 'stack').length > 0 && (
                <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-panel px-4 py-3 text-sm">
                  <span className="text-muted">On the stack</span>
                  {zone('you', 'stack').map((c) => tile(c, 'sm'))}
                </div>
              )}
              {mulliganing && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-panel px-4 py-3">
                  <span className="text-[15px]">
                    {toBottom > 0 ? `Pick ${toBottom} card${toBottom === 1 ? '' : 's'} in your hand to put on the bottom.` : `${game.first === 'you' ? 'You are' : 'Claude is'} on the play. Keep this hand?`}
                  </span>
                  <div className="flex gap-2">
                    <Button onClick={() => commit(keepHand(game))} disabled={toBottom > 0}>
                      Keep
                    </Button>
                    <Button variant="outline" onClick={() => commit(mulligan(game))} disabled={game.players.you.mulligans >= 6}>
                      Mulligan
                    </Button>
                  </div>
                </div>
              )}
              {blocking && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-minus-bg/60 px-4 py-3">
                  <span className="text-[15px]">{`Claude attacks with ${game.cards.filter((c) => c.attacking).map((c) => c.name).join(', ')}. Click your creatures to block, then confirm.`}</span>
                  <Button onClick={confirmBlocks}>{Object.keys(blocks).length ? `Confirm ${Object.keys(blocks).length} block${Object.keys(blocks).length === 1 ? '' : 's'}` : 'No blocks'}</Button>
                </div>
              )}
              {yourTurn && !mulliganing && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[color-mix(in_oklab,var(--deck-accent)_20%,var(--color-panel))] px-4 py-3">
                  <span className="text-[15px]">
                    {attackers ? `Click your creatures to attack (${attackers.length} chosen).` : `Your turn${game.phase === 'main2' ? ', after combat' : ''}. ${game.players.you.landPlayed ? 'Land played.' : ''}`}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {attackers ? (
                      <>
                        <Button onClick={confirmAttack}>{attackers.length ? `Attack with ${attackers.length}` : 'Cancel'}</Button>
                        <Button variant="ghost" onClick={() => setAttackers(null)}>
                          Back
                        </Button>
                      </>
                    ) : (
                      <>
                        {game.phase === 'main1' && others('you').some((c) => isCreature(c, db) && !c.tapped && (!c.sick || /\bHaste\b/.test(db.get(c.name)?.oracleText ?? ''))) && (
                          <Button variant="outline" onClick={() => setAttackers([])}>
                            Attack
                          </Button>
                        )}
                        <Button variant="outline" onClick={() => commit(draw(game, 'you'))}>
                          Draw
                        </Button>
                        <Button onClick={() => commit(endTurn(game))} disabled={zone('you', 'stack').length > 0}>
                          End turn
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Your side */}
            <section className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-panel/60 p-3 sm:p-4" aria-label="Your side">
              <Row label="Battlefield" empty={!others('you').length}>
                {others('you').map((c) => tile(c))}
              </Row>
              <Row label="Lands" empty={!lands('you').length}>
                {lands('you').map((c) => tile(c, 'sm'))}
              </Row>
              <div className="flex flex-wrap items-center gap-2">
                <LifeBox label="You" life={game.players.you.life} onChange={(n) => commit(setLife(game, 'you', n))} accent={game.active === 'you'} />
                <span className="text-[13px] text-muted">{`Library ${zone('you', 'library').length}`}</span>
                {!mulliganing && <LibraryTools game={game} db={db} onChange={commit} />}
              </div>
              <Row label={`Hand · ${zone('you', 'hand').length}`} empty={!zone('you', 'hand').length}>
                {zone('you', 'hand').map((c) => tile(c, 'lg'))}
              </Row>
            </section>
          </div>

          <aside className="flex min-w-0 flex-col gap-3" aria-label="Game details">
            <Panel className="!p-4">
              <h2 className="m-0 mb-2 text-[15px] font-semibold">Graveyards and exile</h2>
              {(['ai', 'you'] as Side[]).map((s) => (
                <div key={s} className="mb-2">
                  <div className="mb-1 text-[12px] text-muted">{s === 'ai' ? 'Claude' : 'You'}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {[...zone(s, 'graveyard'), ...zone(s, 'exile')].length ? [...zone(s, 'graveyard'), ...zone(s, 'exile')].map((c) => tile(c, 'sm')) : <span className="text-[13px] text-muted/70">—</span>}
                  </div>
                </div>
              ))}
            </Panel>
            <Panel className="!p-4">
              <h2 className="m-0 mb-2 text-[15px] font-semibold">Rulings for Claude</h2>
              {game.rulings.length ? (
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
                  {game.rulings.map((r, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="flex-1 text-soft">{r}</span>
                      <button type="button" aria-label={`Remove ruling: ${r}`} onClick={() => commit({ ...game, rulings: game.rulings.filter((_, j) => j !== i) }, false)} className="cursor-pointer border-0 bg-transparent p-0 text-muted hover:text-bone">
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-[13px] text-muted">When you decline a move with a reason, it's kept here and sent with every later request.</p>
              )}
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] text-soft">
                <input type="checkbox" className="size-4 accent-[var(--deck-accent)]" checked={autoAccept} onChange={(e) => setAutoAccept(e.target.checked)} />
                Auto-accept moves that look fine
              </label>
            </Panel>
            <Panel className="!p-4">
              <h2 className="m-0 mb-2 text-[15px] font-semibold">Log</h2>
              <ol className="m-0 flex max-h-[360px] list-none flex-col-reverse gap-1 overflow-y-auto p-0 text-[13px]">
                {[...game.log].reverse().map((l, i) => (
                  <li key={game.log.length - i} className={l.side === 'game' ? 'text-muted' : 'text-soft'}>
                    {l.side !== 'game' && <span className={`mr-1.5 font-semibold ${l.side === 'ai' ? 'text-bone' : 'text-[var(--deck-accent)]'}`}>{l.side === 'ai' ? 'Claude' : 'You'}</span>}
                    {l.text}
                  </li>
                ))}
              </ol>
            </Panel>
          </aside>
        </div>
        <CardSheet card={sel} db={db} actions={actions} onClose={() => setSelected(null)} />
      </div>
    </LayoutGroup>
  );
}

export function VersusPage() {
  const { id } = useParams();
  const deck = useDeck(id);
  // The decks are copied when the match starts, so editing them elsewhere can't reset a game in progress.
  const [match, setMatch] = useState<{ deck: GameDeck; opponent: GameDeck; settings: ClaudeSettings; first: Side; kept?: KeptGame } | null>(null);
  if (deck === undefined) return null;
  if (deck === null) return <p className="text-soft">That deck doesn't exist.</p>;
  if (!match)
    return (
      <Setup
        deck={deck}
        onStart={(opponent, settings, first) => setMatch({ deck, opponent, settings, first })}
        onResume={(kept, settings) => setMatch({ deck: kept.deck, opponent: kept.opponent, settings, first: kept.game.first, kept })}
      />
    );
  return <Game deck={match.deck} opponent={match.opponent} settings={match.settings} first={match.first} kept={match.kept} onNewGame={() => setMatch(null)} />;
}
