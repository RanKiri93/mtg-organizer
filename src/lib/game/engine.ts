// Two-player game state for playing against Claude. The app owns the state and
// does the bookkeeping (shuffling, drawing, untapping, combat damage); card
// effects come in as small generic edits that either player proposes. Rules are
// on the honor system: nothing here refuses a move, it only flags odd ones.
import type { Card } from '../scryfall';
import { isLand, primaryType, type ResolvedEntry } from '../stats';

export type Side = 'you' | 'ai';
export type GZone = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'stack';
export type Phase = 'mulligan' | 'main1' | 'combat' | 'main2';

export interface GCard {
  id: string;
  name: string;
  owner: Side;
  zone: GZone;
  tapped: boolean;
  /** +1/+1 counters on creatures, loyalty on planeswalkers, anything else otherwise. */
  counters: number;
  damage: number;
  /** Came under its controller's control this turn. */
  sick: boolean;
  attacking: boolean;
  /** Id of the attacker this creature blocks. */
  blocking?: string;
  token?: { power: number; toughness: number; type: string };
}

export interface PlayerState {
  life: number;
  landPlayed: boolean;
  mulligans: number;
}

export interface LogLine {
  turn: number;
  side: Side | 'game';
  text: string;
}

export interface GameState {
  cards: GCard[];
  players: Record<Side, PlayerState>;
  turn: number;
  active: Side;
  first: Side;
  phase: Phase;
  log: LogLine[];
  /** Things you told Claude when declining its moves; sent with every later request. */
  rulings: string[];
  /** Claude's own notes to itself between decisions. */
  aiPlan: string;
  nextId: number;
  winner?: Side;
  /** Claude is partway through an effect that needs it to see cards and choose (scry, Impulse, Brainstorm): it finishes with an arrange move. */
  pending?: { source: string; ids: string[] };
}

export type CardDb = Map<string, Card>;

export const other = (s: Side): Side => (s === 'you' ? 'ai' : 'you');
export const sideName = (s: Side) => (s === 'you' ? 'You' : 'Claude');

const num = (v: string | undefined) => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : 0;
};

export function isCreature(c: GCard, db: CardDb): boolean {
  if (c.token) return /creature/i.test(c.token.type);
  return /Creature/.test(db.get(c.name)?.typeLine.split('//')[0] ?? '');
}

export function isLandCard(c: GCard, db: CardDb): boolean {
  const card = db.get(c.name);
  return !c.token && !!card && isLand(card);
}

export function isPermanentCard(c: GCard, db: CardDb): boolean {
  if (c.token) return true;
  const t = primaryType(db.get(c.name));
  return t !== 'Instant' && t !== 'Sorcery';
}

export function stats(c: GCard, db: CardDb): { power: number; toughness: number } {
  if (c.token) return { power: c.token.power + c.counters, toughness: c.token.toughness + c.counters };
  const card = db.get(c.name);
  const bonus = isCreature(c, db) ? c.counters : 0;
  return { power: num(card?.power) + bonus, toughness: num(card?.toughness) + bonus };
}

export function cardsOf(g: GameState, side: Side, zone: GZone): GCard[] {
  return g.cards.filter((c) => c.owner === side && c.zone === zone);
}

const log = (g: GameState, side: LogLine['side'], text: string): GameState => ({ ...g, log: [...g.log, { turn: g.turn, side, text }] });
const patch = (g: GameState, id: string, p: Partial<GCard>): GameState => ({ ...g, cards: g.cards.map((c) => (c.id === id ? { ...c, ...p } : c)) });
const setPlayer = (g: GameState, s: Side, p: Partial<PlayerState>): GameState => ({ ...g, players: { ...g.players, [s]: { ...g.players[s], ...p } } });

function shuffle<T>(xs: T[], random: () => number): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Shuffle one player's library in place in the card order (the order of library cards is draw order). */
export function shuffleLibrary(g: GameState, side: Side, random = Math.random): GameState {
  const lib = shuffle(cardsOf(g, side, 'library'), random);
  return { ...g, cards: [...g.cards.filter((c) => !(c.owner === side && c.zone === 'library')), ...lib] };
}

export function draw(g: GameState, side: Side, n = 1): GameState {
  let next = g;
  for (let i = 0; i < n; i++) {
    const top = cardsOf(next, side, 'library')[0];
    if (!top) return { ...log(next, 'game', `${sideName(side)} can't draw from an empty library.`), winner: other(side) };
    // Drawn cards go to the end of the list so hand order is draw order.
    next = { ...next, cards: [...next.cards.filter((c) => c.id !== top.id), { ...top, zone: 'hand' }] };
  }
  return next;
}

function deal(entries: ResolvedEntry[], owner: Side, startId: number): GCard[] {
  return entries.flatMap((e) =>
    Array.from({ length: e.quantity }, () => ({ name: e.name, owner, zone: 'library' as GZone, tapped: false, counters: 0, damage: 0, sick: false, attacking: false })),
  ).map((c, i) => ({ ...c, id: `c${startId + i}` }));
}

/** Claude's mulligan, by a simple rule: keep 2–5 lands, otherwise mulligan once (to six) and put back an extra spell or land. */
function aiMulligan(g: GameState, db: CardDb, random: () => number): GameState {
  const lands = (hand: GCard[]) => hand.filter((c) => isLandCard(c, db)).length;
  const hand = cardsOf(g, 'ai', 'hand');
  if (lands(hand) >= 2 && lands(hand) <= 5) return log(g, 'ai', 'keeps seven.');
  let next = { ...g, cards: g.cards.map((c) => (c.owner === 'ai' && c.zone === 'hand' ? { ...c, zone: 'library' as GZone } : c)) };
  next = draw(shuffleLibrary(next, 'ai', random), 'ai', 7);
  const fresh = cardsOf(next, 'ai', 'hand');
  const tooManyLands = lands(fresh) > 3;
  const bottom = [...fresh].sort((a, b) => (db.get(b.name)?.cmc ?? 0) - (db.get(a.name)?.cmc ?? 0)).find((c) => isLandCard(c, db) === tooManyLands) ?? fresh[0];
  next = { ...next, cards: [...next.cards.filter((c) => c.id !== bottom.id), { ...bottom, zone: 'library' }] };
  next = setPlayer(next, 'ai', { mulligans: 1 });
  return log(next, 'ai', 'mulligans to six.');
}

export function newGame(yours: ResolvedEntry[], theirs: ResolvedEntry[], db: CardDb, first: Side, random = Math.random): GameState {
  const you = deal(yours, 'you', 1);
  const ai = deal(theirs, 'ai', you.length + 1);
  let g: GameState = {
    cards: [...you, ...ai],
    players: { you: { life: 20, landPlayed: false, mulligans: 0 }, ai: { life: 20, landPlayed: false, mulligans: 0 } },
    turn: 1,
    active: first,
    first,
    phase: 'mulligan',
    log: [],
    rulings: [],
    aiPlan: '',
    nextId: you.length + ai.length + 1,
  };
  g = shuffleLibrary(shuffleLibrary(g, 'you', random), 'ai', random);
  g = draw(draw(g, 'you', 7), 'ai', 7);
  g = log(g, 'game', `${first === 'you' ? 'You are' : 'Claude is'} on the play.`);
  return aiMulligan(g, db, random);
}

/** London mulligan for you: shuffle the hand back and draw seven; put cards back with `bottom`. */
export function mulligan(g: GameState, random = Math.random): GameState {
  let next = { ...g, cards: g.cards.map((c) => (c.owner === 'you' && c.zone === 'hand' ? { ...c, zone: 'library' as GZone } : c)) };
  next = draw(shuffleLibrary(next, 'you', random), 'you', 7);
  return setPlayer(next, 'you', { mulligans: g.players.you.mulligans + 1 });
}

export function bottom(g: GameState, id: string): GameState {
  const card = g.cards.find((c) => c.id === id);
  if (!card) return g;
  return { ...g, cards: [...g.cards.filter((c) => c.id !== id), { ...card, zone: 'library' }] };
}

export function keepHand(g: GameState): GameState {
  const m = g.players.you.mulligans;
  return beginTurn(log({ ...g, phase: 'main1' }, 'you', m ? `keeps ${7 - m}.` : 'keeps seven.'), g.first);
}

/** Untap, draw (not on the first turn of the game), and move to the first main phase. */
export function beginTurn(g: GameState, side: Side): GameState {
  let next: GameState = {
    ...g,
    active: side,
    phase: 'main1',
    cards: g.cards.map((c) => (c.owner === side && c.zone === 'battlefield' ? { ...c, tapped: false, sick: false } : c)),
  };
  next = setPlayer(next, side, { landPlayed: false });
  next = log(next, 'game', `Turn ${next.turn}: ${side === 'you' ? 'your' : "Claude's"} turn.`);
  if (next.turn > 1) next = draw(next, side);
  return next;
}

/** Cleanup: damage wears off, combat ends, and the other player's turn begins. */
export function endTurn(g: GameState): GameState {
  const cleared = { ...g, cards: g.cards.map((c) => ({ ...c, damage: 0, attacking: false, blocking: undefined })), turn: g.turn + 1 };
  return beginTurn(cleared, other(g.active));
}

/** Move a card between zones. Tokens that leave the battlefield cease to exist. */
export function moveCard(g: GameState, id: string, zone: GZone, opts: { tapped?: boolean } = {}): GameState {
  const card = g.cards.find((c) => c.id === id);
  if (!card) return g;
  if (card.token && card.zone === 'battlefield' && zone !== 'battlefield') return { ...g, cards: g.cards.filter((c) => c.id !== id) };
  const reset: Partial<GCard> = { zone, tapped: opts.tapped ?? false, damage: 0, attacking: false, blocking: undefined, counters: 0, sick: zone === 'battlefield' };
  if (zone === 'library') return { ...g, cards: [...g.cards.filter((c) => c.id !== id), { ...card, ...reset }] };
  return patch(g, id, reset);
}

/** Card kinds an effect can ask for ("reveal until you reveal a land"). */
export type CardFilter = 'any' | 'land' | 'nonland' | 'creature' | 'noncreature' | 'instant_or_sorcery' | 'artifact' | 'enchantment' | 'permanent';
export const CARD_FILTERS: CardFilter[] = ['any', 'land', 'nonland', 'creature', 'noncreature', 'instant_or_sorcery', 'artifact', 'enchantment', 'permanent'];

export function matchesFilter(card: GCard, db: CardDb, filter: CardFilter, maxMv: number | null = null): boolean {
  const info = db.get(card.name);
  const type = info?.typeLine ?? '';
  if (maxMv !== null && (info?.cmc ?? 0) > maxMv) return false;
  switch (filter) {
    case 'any':
      return true;
    case 'land':
      return /\bLand\b/.test(type);
    case 'nonland':
      return !/\bLand\b/.test(type);
    case 'creature':
      return /\bCreature\b/.test(type);
    case 'noncreature':
      return !/\bCreature\b/.test(type);
    case 'instant_or_sorcery':
      return /\b(Instant|Sorcery)\b/.test(type);
    case 'artifact':
      return /\bArtifact\b/.test(type);
    case 'enchantment':
      return /\bEnchantment\b/.test(type);
    case 'permanent':
      return !/\b(Instant|Sorcery)\b/.test(type);
  }
}

export type RestTo = 'bottom_random' | 'bottom' | 'graveyard' | 'exile';

/**
 * Reveal cards from the top of a library until one matches, put it into `to`,
 * and the other revealed cards where `rest` says (Abundant Harvest, cascade).
 */
export function revealUntil(g: GameState, side: Side, db: CardDb, opts: { filter: CardFilter; maxMv?: number | null; to: GZone; tapped?: boolean; rest: RestTo }, random = Math.random): GameState {
  const lib = cardsOf(g, side, 'library');
  const hit = lib.findIndex((c) => matchesFilter(c, db, opts.filter, opts.maxMv ?? null));
  const revealed = hit === -1 ? lib : lib.slice(0, hit + 1);
  const found = hit === -1 ? null : lib[hit];
  const others = found ? revealed.slice(0, -1) : revealed;
  let next = g;
  if (found) next = opts.to === 'battlefield' ? enterBattlefield(next, found.id, db, !!opts.tapped) : opts.to === 'library' ? putOnTop(next, found.id) : moveCard(next, found.id, opts.to);
  const rest = opts.rest === 'bottom_random' ? shuffle(others, random) : others;
  for (const c of rest) next = opts.rest === 'graveyard' || opts.rest === 'exile' ? moveCard(next, c.id, opts.rest) : putOnBottom(next, c.id);
  const names = revealed.map((c) => c.name).join(', ') || 'nothing';
  const where = { bottom_random: 'on the bottom in a random order', bottom: 'on the bottom', graveyard: 'into the graveyard', exile: 'into exile' }[opts.rest];
  const what = found ? `puts ${found.name} ${opts.to === 'battlefield' ? 'onto the battlefield' : `into ${opts.to === 'hand' ? 'hand' : opts.to}`}` : `finds no ${opts.filter.replace('_', ' ')} card`;
  return log(next, side, `reveals ${names}; ${what}${others.length ? `, and the rest go ${where}` : ''}.`);
}

/** Put a card on the bottom of its owner's library (the last library card in list order). Tokens cease to exist. */
export const putOnBottom = (g: GameState, id: string): GameState => moveCard(g, id, 'library');

/** Put a card on top of its owner's library (the first library card in list order is drawn next). */
export function putOnTop(g: GameState, id: string): GameState {
  const card = g.cards.find((c) => c.id === id);
  if (!card || (card.token && card.zone === 'battlefield')) return g.cards.some((c) => c.id === id) ? { ...g, cards: g.cards.filter((c) => c.id !== id) } : g;
  const moved: GCard = { ...card, zone: 'library', tapped: false, damage: 0, attacking: false, blocking: undefined, counters: 0, sick: false };
  return { ...g, cards: [moved, ...g.cards.filter((c) => c.id !== id)] };
}

export function enterBattlefield(g: GameState, id: string, db: CardDb, tapped = false): GameState {
  const next = moveCard(g, id, 'battlefield', { tapped });
  const card = next.cards.find((c) => c.id === id);
  const loyalty = card ? num(db.get(card.name)?.loyalty) : 0;
  return loyalty ? patch(next, id, { counters: loyalty }) : next;
}

export function playLand(g: GameState, id: string, db: CardDb, tapped = false): GameState {
  const card = g.cards.find((c) => c.id === id);
  if (!card) return g;
  const next = enterBattlefield(setPlayer(g, card.owner, { landPlayed: true }), id, db, tapped);
  return log(next, card.owner, `plays ${card.name}${tapped ? ' (tapped)' : ''}.`);
}

/** A spell resolves: permanents enter the battlefield, instants and sorceries go to the graveyard. */
export function resolveSpell(g: GameState, id: string, db: CardDb): GameState {
  const card = g.cards.find((c) => c.id === id);
  if (!card) return g;
  return isPermanentCard(card, db) ? enterBattlefield(g, id, db) : moveCard(g, id, 'graveyard');
}

export function setLife(g: GameState, side: Side, life: number): GameState {
  const next = setPlayer(g, side, { life });
  return life <= 0 && !g.winner ? { ...log(next, 'game', `${sideName(side)} ${side === 'you' ? 'are' : 'is'} at ${life} life.`), winner: other(side) } : next;
}

export function tap(g: GameState, id: string, tapped: boolean): GameState {
  return patch(g, id, { tapped });
}

export function addCounters(g: GameState, id: string, delta: number): GameState {
  const c = g.cards.find((x) => x.id === id);
  return c ? patch(g, id, { counters: c.counters + delta }) : g;
}

export function createToken(g: GameState, owner: Side, token: { name: string; power: number; toughness: number; type: string }, tapped = false): GameState {
  const card: GCard = { id: `c${g.nextId}`, name: token.name, owner, zone: 'battlefield', tapped, counters: 0, damage: 0, sick: true, attacking: false, token: { power: token.power, toughness: token.toughness, type: token.type } };
  return { ...g, cards: [...g.cards, card], nextId: g.nextId + 1 };
}

/** State-based actions: lethal damage, zero toughness, zero loyalty. */
export function checkDeaths(g: GameState, db: CardDb): GameState {
  let next = g;
  for (const c of g.cards) {
    if (c.zone !== 'battlefield') continue;
    const pw = /Planeswalker/.test(db.get(c.name)?.typeLine ?? '');
    const dies = isCreature(c, db) ? stats(c, db).toughness <= 0 || c.damage >= stats(c, db).toughness : pw && c.counters <= 0;
    if (dies) next = log(moveCard(next, c.id, 'graveyard'), c.owner, `${c.name} dies.`);
  }
  return next;
}

export function damage(g: GameState, target: string, amount: number, db: CardDb): GameState {
  if (target === 'you' || target === 'ai') return setLife(g, target, g.players[target].life - amount);
  const c = g.cards.find((x) => x.id === target);
  if (!c || c.zone !== 'battlefield') return g;
  const pw = /Planeswalker/.test(db.get(c.name)?.typeLine ?? '');
  return checkDeaths(pw && !isCreature(c, db) ? patch(g, target, { counters: c.counters - amount }) : patch(g, target, { damage: c.damage + amount }), db);
}

export function declareAttackers(g: GameState, ids: string[]): GameState {
  if (!ids.length) return g;
  const names = g.cards.filter((c) => ids.includes(c.id)).map((c) => c.name);
  const next = { ...g, phase: 'combat' as Phase, cards: g.cards.map((c) => (ids.includes(c.id) ? { ...c, attacking: true, tapped: true } : c)) };
  return log(next, g.active, `attacks with ${names.join(', ')}.`);
}

export function declareBlocks(g: GameState, blocks: { blocker: string; attacker: string }[]): GameState {
  const by = new Map(blocks.map((b) => [b.blocker, b.attacker]));
  const next = { ...g, cards: g.cards.map((c) => (by.has(c.id) ? { ...c, blocking: by.get(c.id) } : c)) };
  const name = (id: string) => g.cards.find((c) => c.id === id)?.name ?? id;
  return blocks.length ? log(next, other(g.active), `blocks: ${blocks.map((b) => `${name(b.blocker)} on ${name(b.attacker)}`).join(', ')}.`) : log(next, other(g.active), 'no blocks.');
}

/**
 * Basic combat damage: blocked attackers trade with their blockers (attacker
 * damage assigned in blocker order), unblocked ones hit the player. First
 * strike, trample, lifelink and friends are left to the players to apply.
 */
export function resolveCombat(g: GameState, db: CardDb): GameState {
  const defender = other(g.active);
  let next = g;
  let toPlayer = 0;
  for (const a of g.cards.filter((c) => c.attacking && c.zone === 'battlefield')) {
    const blockers = g.cards.filter((c) => c.blocking === a.id && c.zone === 'battlefield');
    const power = stats(a, db).power;
    if (!blockers.length) {
      toPlayer += power;
      continue;
    }
    let left = power;
    for (const b of blockers) {
      const need = Math.max(0, stats(b, db).toughness - b.damage);
      const dealt = b === blockers[blockers.length - 1] ? left : Math.min(left, need);
      next = patch(next, b.id, { damage: (next.cards.find((c) => c.id === b.id)?.damage ?? 0) + dealt });
      left -= dealt;
      next = patch(next, a.id, { damage: (next.cards.find((c) => c.id === a.id)?.damage ?? 0) + stats(b, db).power });
    }
  }
  if (toPlayer) next = log(setLife(next, defender, next.players[defender].life - toPlayer), 'game', `${sideName(defender)} take${defender === 'ai' ? 's' : ''} ${toPlayer} combat damage.`);
  next = checkDeaths(next, db);
  return { ...next, phase: 'main2', cards: next.cards.map((c) => ({ ...c, attacking: false, blocking: undefined })) };
}

export function addLog(g: GameState, side: LogLine['side'], text: string): GameState {
  return log(g, side, text);
}
