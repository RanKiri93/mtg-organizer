// The solo playtest board's rules: zones, library order, moves, shuffles,
// tokens and counters. Pure functions on a Game, so the page can keep an
// undo history by holding on to earlier values.
import type { Card } from './scryfall';
import { shuffledLibrary, type ResolvedEntry } from './stats';
import { tokenLabel } from './tokens';

export type Zone = 'library' | 'hand' | 'battlefield' | 'lands' | 'graveyard' | 'exile';

export interface PlayCard {
  uid: string;
  entry: ResolvedEntry;
  zone: Zone;
  tapped: boolean;
  /** Showing the back: the other face of a double-faced card, or face down for anything else. */
  flipped: boolean;
  counters: number;
  /** Made during the game; it stops existing when it leaves the battlefield. */
  token?: boolean;
  /**
   * Cards merged with this one by mutate, under it in order. This card is the
   * top: the pile is one permanent with its tapped state and counters.
   */
  merged?: PlayCard[];
}

export interface Game {
  /** In library order for library cards (first is the top); other zones keep their own order. */
  cards: PlayCard[];
  turn: number;
  onPlay: boolean;
  mulligans: number;
  /** Cards still to put on the bottom after a London mulligan. */
  toBottom: number;
  landPlayed: boolean;
  /** On the draw, until you've drawn for your first turn. */
  drawFirst?: boolean;
  /** The sideboard plan (guide id) this game is played with; missing for the main deck. */
  plan?: string;
  life: number;
  opponentLife: number;
}

let uidSeq = 0;
const uid = () => `${Date.now().toString(36)}-${(uidSeq++).toString(36)}`;

const fresh = (entry: ResolvedEntry, zone: Zone): PlayCard => ({ uid: uid(), entry, zone, tapped: false, flipped: false, counters: 0 });

export function newGame(entries: ResolvedEntry[], onPlay: boolean, mulligans = 0, random = Math.random): Game {
  const cards = shuffledLibrary(entries, random).map((e) => fresh(e, 'library'));
  cards.slice(0, 7).forEach((c) => (c.zone = 'hand'));
  return { cards, turn: 1, onPlay, mulligans, toBottom: mulligans, landPlayed: false, ...(!onPlay && { drawFirst: true }), life: 20, opponentLife: 20 };
}

export const inZone = (g: Game, z: Zone) => g.cards.filter((c) => c.zone === z);
export const library = (g: Game) => inZone(g, 'library');

const inPlay = (z: Zone) => z === 'battlefield' || z === 'lands';
/** A card as it is on its own: no pile, no permanent state. */
const loose = (c: PlayCard, zone: Zone): PlayCard => ({ ...c, zone, tapped: false, flipped: false, counters: 0, merged: undefined });

/**
 * Moves a card to a zone. For the library, `where` says top or bottom. A
 * token that leaves the battlefield is gone. Moving resets tapped, flipped
 * and counters, as leaving play does, except between the two battlefield rows.
 * A mutated pile leaving play goes all together, each card on its own again.
 */
export function moveTo(g: Game, id: string, zone: Zone, where: 'top' | 'bottom' = 'top'): Game {
  const card = g.cards.find((c) => c.uid === id);
  if (!card) return g;
  const playsLand = zone === 'lands' && card.zone === 'hand';
  const rest = g.cards.filter((c) => c.uid !== id);
  const staysInPlay = inPlay(card.zone) && inPlay(zone);
  const moved: PlayCard[] = staysInPlay
    ? [{ ...card, zone }]
    : [card, ...(card.merged ?? [])].filter((c) => !c.token || inPlay(zone)).map((c) => loose(c, zone));
  let cards: PlayCard[];
  if (zone === 'library') {
    const top = rest.findIndex((c) => c.zone === 'library');
    cards = where === 'bottom' || top < 0 ? [...rest, ...moved] : [...rest.slice(0, top), ...moved, ...rest.slice(top)];
  } else {
    const at = g.cards.findIndex((c) => c.uid === id);
    cards = [...g.cards.slice(0, at), ...moved, ...g.cards.slice(at + 1)];
  }
  return { ...g, cards, landPlayed: g.landPlayed || playsLand };
}

/** Creatures a mutating card can merge with: your non-Human creatures (tokens count). */
export function mutateTargets(g: Game, id: string): PlayCard[] {
  return g.cards.filter((c) => {
    if (c.uid === id || !inPlay(c.zone)) return false;
    const type = c.entry.card?.typeLine.split('//')[0] ?? '';
    return c.token && !c.entry.card ? !/\bHuman\b/i.test(c.entry.name) : /\bCreature\b/.test(type) && !/\bHuman\b/.test(type);
  });
}

/** Whether a card has mutate (by its rules text). */
export const canMutate = (c: PlayCard) => /\bMutate\b/.test(c.entry.card?.oracleText ?? '');

/** Rebuilds a pile from its cards, top first, keeping the permanent's tapped state and counters. */
function pile(pieces: PlayCard[], from: PlayCard): PlayCard {
  const [top, ...under] = pieces;
  return { ...top, zone: from.zone, tapped: from.tapped, counters: from.counters, flipped: false, merged: under.length ? under.map((c) => loose(c, from.zone)) : undefined };
}

/** Mutates `id` onto the creature `targetId`, over it (its characteristics win) or under it. */
export function mutate(g: Game, id: string, targetId: string, side: 'over' | 'under'): Game {
  const card = g.cards.find((c) => c.uid === id);
  const target = g.cards.find((c) => c.uid === targetId);
  if (!card || !target || id === targetId || !inPlay(target.zone)) return g;
  const mine = [card, ...(card.merged ?? [])];
  const theirs = [target, ...(target.merged ?? [])];
  const merged = pile(side === 'over' ? [...mine, ...theirs] : [...theirs, ...mine], target);
  return { ...g, cards: g.cards.filter((c) => c.uid !== id).map((c) => (c.uid === targetId ? merged : c)) };
}

/** The cards of a pile, top first. */
export const pieces = (c: PlayCard): PlayCard[] => [c, ...(c.merged ?? [])];

/** Takes the card at `index` (1 or more: under the top) out of a pile and puts it on the battlefield by itself. */
export function splitOff(g: Game, id: string, index: number): Game {
  const top = g.cards.find((c) => c.uid === id);
  if (!top?.merged || index < 1 || index > top.merged.length) return g;
  const all = pieces(top);
  const piece = loose(all[index], 'battlefield');
  const left = pile(all.filter((_, i) => i !== index), top);
  const at = g.cards.findIndex((c) => c.uid === id);
  return { ...g, cards: [...g.cards.slice(0, at), left, piece, ...g.cards.slice(at + 1)] };
}

/** Puts the card at `index` of a pile on top, so the pile has its characteristics. */
export function makeTop(g: Game, id: string, index: number): Game {
  const top = g.cards.find((c) => c.uid === id);
  if (!top?.merged || index < 1 || index > top.merged.length) return g;
  const all = pieces(top);
  const reordered = pile([all[index], ...all.filter((_, i) => i !== index)], top);
  return { ...g, cards: g.cards.map((c) => (c.uid === id ? reordered : c)) };
}

/** Draws `n` cards from the top. */
export function draw(g: Game, n = 1): Game {
  const top = new Set(library(g).slice(0, n).map((c) => c.uid));
  return { ...g, cards: g.cards.map((c) => (top.has(c.uid) ? { ...c, zone: 'hand' } : c)) };
}

/** Puts the top `n` cards into the graveyard. */
export function mill(g: Game, n = 1): Game {
  const top = new Set(library(g).slice(0, n).map((c) => c.uid));
  return { ...g, cards: g.cards.map((c) => (top.has(c.uid) ? { ...c, zone: 'graveyard' } : c)) };
}

/** Shuffles the library in place; other zones keep their order. */
export function shuffle(g: Game, random = Math.random): Game {
  const lib = library(g);
  for (let i = lib.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [lib[i], lib[j]] = [lib[j], lib[i]];
  }
  let k = 0;
  return { ...g, cards: g.cards.map((c) => (c.zone === 'library' ? lib[k++] : c)) };
}

/** A search: take one card out of the library, shuffle (if asked), then put the card where it goes. */
export function tutor(g: Game, id: string, zone: Zone, opts: { shuffle: boolean }, random = Math.random): Game {
  const card = g.cards.find((c) => c.uid === id && c.zone === 'library');
  if (!card) return g;
  // Park it outside the library while shuffling, so a tutor to the top lands on top.
  const parked = { ...g, cards: g.cards.map((c) => (c.uid === id ? { ...c, zone: 'exile' as Zone } : c)) };
  const shuffled = opts.shuffle ? shuffle(parked, random) : parked;
  return moveTo({ ...shuffled, landPlayed: g.landPlayed }, id, zone, 'top');
}

export type Destination = 'top' | 'bottom' | 'graveyard' | 'hand' | 'exile';

/**
 * Finishes looking at the top cards (scry, surveil and the like): `plan` lists
 * the looked-at cards in the order to leave them on top, each with where it goes.
 */
export function arrangeTop(g: Game, plan: { uid: string; to: Destination }[]): Game {
  const ids = new Set(plan.map((p) => p.uid));
  const zoneOf = (to: Destination): Zone => (to === 'top' || to === 'bottom' ? 'library' : to);
  const byId = new Map(g.cards.map((c) => [c.uid, c]));
  const others = g.cards.filter((c) => !ids.has(c.uid));
  const top = plan.filter((p) => p.to === 'top').map((p) => byId.get(p.uid)!);
  const bottom = plan.filter((p) => p.to === 'bottom').map((p) => byId.get(p.uid)!);
  const elsewhere = plan.filter((p) => p.to !== 'top' && p.to !== 'bottom').map((p) => ({ ...byId.get(p.uid)!, zone: zoneOf(p.to) }));
  const firstLib = others.findIndex((c) => c.zone === 'library');
  const at = firstLib < 0 ? others.length : firstLib;
  return { ...g, cards: [...others.slice(0, at), ...top, ...others.slice(at), ...bottom, ...elsewhere] };
}

export function createToken(g: Game, name: string, pt?: string): Game {
  const label = pt ? `${name} ${pt}` : name;
  const entry: ResolvedEntry = { name: label, quantity: 1 };
  return { ...g, cards: [...g.cards, { ...fresh(entry, 'battlefield'), token: true }] };
}

/** Puts `n` copies of a real token on the battlefield, picture and all. */
export function createTokenCards(g: Game, card: Card, n = 1): Game {
  const entry: ResolvedEntry = { name: tokenLabel(card), quantity: 1, card };
  return { ...g, cards: [...g.cards, ...Array.from({ length: n }, () => ({ ...fresh(entry, 'battlefield'), token: true }))] };
}

export const update = (g: Game, id: string, change: Partial<PlayCard>): Game => ({ ...g, cards: g.cards.map((c) => (c.uid === id ? { ...c, ...change } : c)) });

/** Untaps and draws for the next turn. On the draw, the first call only draws for turn 1. */
export function nextTurn(g: Game): Game {
  if (g.drawFirst) return draw({ ...g, drawFirst: undefined });
  return draw({ ...g, turn: g.turn + 1, landPlayed: false, cards: g.cards.map((c) => ({ ...c, tapped: false })) });
}

/** Whether a card has a second face with its own picture (transform, modal double-faced). */
export const hasBack = (c: PlayCard) => !!c.entry.card?.backImage;
