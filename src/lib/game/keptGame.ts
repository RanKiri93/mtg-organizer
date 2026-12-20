// A game against Claude that isn't finished, kept in this browser's storage so
// a reload, a closed app or a look at another page doesn't lose it, along with
// the moves already paid for. The API key is never part of it.
import type { Deck } from '../../data/db';
import type { AiAction, Window } from './actions';
import type { GameState } from './engine';

/** A deck as the game needs it, copied when the game starts so later edits don't change it. */
export type GameDeck = Pick<Deck, 'id' | 'name' | 'main'>;

/** What Claude owed or had proposed when the game was left. */
export interface Waiting {
  window: Window;
  /** Its proposed move, if it had answered: no need to ask (and pay) again. */
  proposal?: { action: AiAction; warnings: string[] };
}

export interface KeptGame {
  deck: GameDeck;
  opponent: GameDeck;
  game: GameState;
  /** Earlier states, for undo. */
  past: GameState[];
  waiting?: Waiting;
  /** The decision to carry on with once a "look" effect is finished. */
  resume?: Window;
  /** API cost so far, in dollars. */
  spent: number;
  /** Requests so far. */
  moves: number;
  autoAccept: boolean;
  /** When it was last played. */
  at: number;
}

/** Undo steps kept with a game: each is a whole table, so only the latest few. */
export const KEPT_UNDO = 10;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageKey = (deckId: string) => `claude-game:${deckId}`;

export const gameDeck = ({ id, name, main }: GameDeck): GameDeck => ({ id, name, main });

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isDeck = (x: unknown) =>
  isObject(x) && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.main) && x.main.every((e) => isObject(e) && typeof e.name === 'string' && typeof e.quantity === 'number');
const isPlayer = (x: unknown) => isObject(x) && typeof x.life === 'number' && typeof x.mulligans === 'number';
const isGame = (x: unknown) =>
  isObject(x) &&
  Array.isArray(x.cards) &&
  x.cards.every((c) => isObject(c) && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.zone === 'string') &&
  isObject(x.players) &&
  isPlayer(x.players.you) &&
  isPlayer(x.players.ai) &&
  typeof x.turn === 'number' &&
  typeof x.phase === 'string' &&
  Array.isArray(x.log) &&
  Array.isArray(x.rulings);
const WINDOWS: unknown[] = ['main', 'block', 'respond', 'resolve'] satisfies Window[];
const isWaiting = (x: unknown) =>
  isObject(x) && WINDOWS.includes(x.window) && (x.proposal === undefined || (isObject(x.proposal) && isObject(x.proposal.action) && typeof x.proposal.action.type === 'string' && Array.isArray(x.proposal.warnings)));
const readable = (x: unknown): x is KeptGame =>
  isObject(x) &&
  isDeck(x.deck) &&
  isDeck(x.opponent) &&
  isGame(x.game) &&
  Array.isArray(x.past) &&
  x.past.every(isGame) &&
  (x.waiting === undefined || isWaiting(x.waiting)) &&
  (x.resume === undefined || WINDOWS.includes(x.resume)) &&
  typeof x.spent === 'number' &&
  typeof x.moves === 'number';

/** The deck's unfinished game against Claude, if there is one that can still be read. */
export function loadGame(deckId: string, store?: Store): KeptGame | undefined {
  try {
    const kept: unknown = JSON.parse((store ?? localStorage).getItem(storageKey(deckId)) ?? 'null');
    return readable(kept) ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the game, or forgets it when given none. False when the browser wouldn't store it. */
export function storeGame(deckId: string, kept: KeptGame | undefined, store?: Store): boolean {
  let s: Store;
  try {
    s = store ?? localStorage;
    if (!kept) {
      s.removeItem(storageKey(deckId));
      return true;
    }
  } catch {
    return false;
  }
  // When storage is nearly full, the game itself matters more than its undo steps.
  for (const steps of [KEPT_UNDO, 0]) {
    try {
      s.setItem(storageKey(deckId), JSON.stringify({ ...kept, past: steps ? kept.past.slice(-steps) : [] }));
      return true;
    } catch {
      /* try smaller */
    }
  }
  return false;
}
