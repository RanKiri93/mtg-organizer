// A goldfish game, kept in this browser's storage so a reload, a closed app or
// a look at another page doesn't clear the board.
import type { DeckEntry } from './parseDeck';
import { pieces, type Game, type PlayCard } from './playtest';
import { sameCardKey, type Card } from './scryfall';

export interface KeptPlaytest {
  game: Game;
  /** Earlier states, for undo. */
  past: Game[];
}

/** Undo steps kept with a game: each is a whole board, so only the latest few. */
export const KEPT_UNDO = 10;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageKey = (deckId: string) => `goldfish:${deckId}`;

/** A card as stored: its Scryfall data is written once, under `cards`, rather than with every copy in every undo step. */
type Slim = Omit<PlayCard, 'entry' | 'merged'> & { name: string; card?: string; merged?: Slim[] };
type SlimGame = Omit<Game, 'cards'> & { cards: Slim[] };
interface Stored {
  cards: Record<string, Card>;
  game: SlimGame;
  past: SlimGame[];
}

function pack({ game, past }: KeptPlaytest): Stored {
  const cards: Record<string, Card> = {};
  const slim = ({ entry, merged, ...rest }: PlayCard): Slim => {
    // The board never looks at legality or prices, which are most of a card's size.
    if (entry.card) cards[entry.card.id] ??= { ...entry.card, legalities: {}, priceUsd: undefined, priceEur: undefined, cardmarketUrl: undefined };
    return { ...rest, name: entry.name, card: entry.card?.id, merged: merged?.map(slim) };
  };
  const slimGame = (g: Game): SlimGame => ({ ...g, cards: g.cards.map(slim) });
  return { game: slimGame(game), past: past.map(slimGame), cards };
}

function unpack(s: Stored): KeptPlaytest {
  const full = ({ name, card, merged, ...rest }: Slim): PlayCard => ({
    ...rest,
    entry: { name, quantity: 1, ...(card && s.cards[card] && { card: s.cards[card] }) },
    ...(merged && { merged: merged.map(full) }),
  });
  const fullGame = (g: SlimGame): Game => ({ ...g, cards: g.cards.map(full) });
  return { game: fullGame(s.game), past: s.past.map(fullGame) };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const ZONES: unknown[] = ['library', 'hand', 'battlefield', 'lands', 'graveyard', 'exile'];
const isCard = (x: unknown): boolean =>
  isObject(x) && typeof x.uid === 'string' && typeof x.name === 'string' && ZONES.includes(x.zone) && typeof x.counters === 'number' && (x.merged === undefined || (Array.isArray(x.merged) && x.merged.every(isCard)));
const isGame = (x: unknown) =>
  isObject(x) &&
  Array.isArray(x.cards) &&
  x.cards.every(isCard) &&
  typeof x.onPlay === 'boolean' &&
  [x.turn, x.mulligans, x.toBottom, x.life, x.opponentLife].every((n) => typeof n === 'number');
const readable = (x: unknown): x is Stored =>
  isObject(x) && isObject(x.cards) && Object.values(x.cards).every((c) => isObject(c) && typeof c.typeLine === 'string') && isGame(x.game) && Array.isArray(x.past) && x.past.every(isGame);

/** The deck's goldfish game, if there is one that can still be read. */
export function loadPlaytest(deckId: string, store?: Store): KeptPlaytest | undefined {
  try {
    const kept: unknown = JSON.parse((store ?? localStorage).getItem(storageKey(deckId)) ?? 'null');
    return readable(kept) ? unpack(kept) : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the game, or forgets it when given none. False when the browser wouldn't store it. */
export function storePlaytest(deckId: string, kept: KeptPlaytest | undefined, store?: Store): boolean {
  // When storage is nearly full, the board itself matters more than its undo steps.
  for (const steps of [KEPT_UNDO, 0]) {
    try {
      const s = store ?? localStorage;
      if (kept) s.setItem(storageKey(deckId), JSON.stringify(pack({ game: kept.game, past: steps ? kept.past.slice(-steps) : [] })));
      else s.removeItem(storageKey(deckId));
      return true;
    } catch {
      /* try smaller */
    }
  }
  return false;
}

/** Whether a game is being played with exactly these cards, wherever they are now. Tokens don't count. */
export function playsList(game: Game, entries: DeckEntry[]): boolean {
  const left = new Map<string, number>();
  const add = (name: string, n: number) => left.set(sameCardKey(name), (left.get(sameCardKey(name)) ?? 0) + n);
  for (const e of entries) add(e.name, e.quantity);
  for (const c of game.cards.flatMap(pieces)) if (!c.token) add(c.entry.name, -1);
  return [...left.values()].every((n) => n === 0);
}
