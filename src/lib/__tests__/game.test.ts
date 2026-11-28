import { describe, expect, it } from 'vitest';
import type { Card } from '../scryfall';
import { beginTurn, declareAttackers, declareBlocks, endTurn, keepHand, newGame, resolveCombat, type CardDb, type GameState } from '../game/engine';
import { applyAction, badReferences, describe as describeMove, warnings, type Effect } from '../game/actions';
import { boardPrompt, parseAction, windowPrompt } from '../game/claude';

const card = (name: string, over: Partial<Card>): Card => ({
  key: name.toLowerCase(), id: name, oracleId: name, name, manaCost: '', cmc: 0, typeLine: 'Creature — Bear', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});
const db: CardDb = new Map([
  ['Mountain', card('Mountain', { typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)' })],
  ['Grizzly Bears', card('Grizzly Bears', { manaCost: '{1}{G}', cmc: 2, power: '2', toughness: '2' })],
  ['Lightning Bolt', card('Lightning Bolt', { manaCost: '{R}', cmc: 1, typeLine: 'Instant', oracleText: 'Lightning Bolt deals 3 damage to any target.' })],
]);
const deck = [
  { name: 'Mountain', quantity: 20, card: db.get('Mountain') },
  { name: 'Grizzly Bears', quantity: 20, card: db.get('Grizzly Bears') },
  { name: 'Lightning Bolt', quantity: 20, card: db.get('Lightning Bolt') },
];
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function start(): GameState {
  return keepHand(newGame(deck, deck, db, 'you', rand));
}

describe('game engine', () => {
  it('deals seven each, hides nothing in the wrong zone, and skips the first draw', () => {
    const g = start();
    expect(g.cards.filter((c) => c.owner === 'you' && c.zone === 'hand')).toHaveLength(7);
    expect(g.cards.filter((c) => c.owner === 'ai' && c.zone === 'hand').length).toBeGreaterThanOrEqual(6);
    expect(g.cards.filter((c) => c.owner === 'you' && c.zone === 'library')).toHaveLength(53);
    const next = endTurn(g);
    expect(next.active).toBe('ai');
    expect(next.cards.filter((c) => c.owner === 'ai' && c.zone === 'hand').length).toBe(g.cards.filter((c) => c.owner === 'ai' && c.zone === 'hand').length + 1);
  });

  it("applies Claude's moves and resolves combat", () => {
    let g = endTurn(start());
    const bolt = { ...g.cards.find((c) => c.owner === 'ai' && c.name === 'Lightning Bolt')!, zone: 'hand' as const };
    const land = { ...g.cards.find((c) => c.owner === 'ai' && c.name === 'Mountain')!, zone: 'battlefield' as const };
    const bear = { ...g.cards.find((c) => c.owner === 'ai' && c.name === 'Grizzly Bears')!, zone: 'battlefield' as const, sick: false };
    const theirBear = { ...g.cards.find((c) => c.owner === 'you' && c.name === 'Grizzly Bears')!, zone: 'battlefield' as const };
    g = { ...g, cards: g.cards.map((c) => [bolt, land, bear, theirBear].find((x) => x.id === c.id) ?? c) };

    const cast = { type: 'cast_spell' as const, card_id: bolt.id, tap_ids: [land.id], targets: '', say: '', plan: '', effects: [{ kind: 'damage' as const, target: 'opponent', amount: 3, zone: null, name: null, power: null, toughness: null, tapped: null, filter: null, rest: null }] };
    expect(badReferences(g, cast)).toEqual([]);
    expect(warnings(g, cast, db, 'main')).toEqual([]);
    g = applyAction(g, cast, db);
    expect(g.players.you.life).toBe(17);
    expect(g.cards.find((c) => c.id === bolt.id)!.zone).toBe('graveyard');

    g = declareAttackers(g, [bear.id]);
    g = resolveCombat(declareBlocks(g, [{ blocker: theirBear.id, attacker: bear.id }]), db);
    expect(g.cards.find((c) => c.id === bear.id)!.zone).toBe('graveyard');
    expect(g.cards.find((c) => c.id === theirBear.id)!.zone).toBe('graveyard');
    expect(g.phase).toBe('main2');
  });

  it('flags odd moves and unknown ids', () => {
    const g = beginTurn(start(), 'ai');
    const attack = { type: 'attack' as const, attacker_ids: ['c9999'], say: '', plan: '' };
    expect(badReferences(g, attack)).toHaveLength(1);
    const handLand = g.cards.find((c) => c.owner === 'ai' && c.zone === 'hand')!;
    expect(warnings({ ...g, players: { ...g.players, ai: { ...g.players.ai, landPlayed: true } } }, { type: 'play_land', card_id: handLand.id, enters_tapped: false, say: '', plan: '' }, db, 'main')).toContain('Claude already played a land this turn.');
  });

  it("never shows Claude your hand", () => {
    const g = start();
    const prompt = boardPrompt(g, db);
    for (const c of g.cards.filter((x) => x.owner === 'you' && x.zone === 'hand')) expect(prompt).not.toContain(`[${c.id}]`);
  });
});


describe('parseAction', () => {
  it('fills optional effect fields and defaults', () => {
    const r = parseAction('cast_spell', { card_id: 'c3', tap_ids: ['c9'], effects: [{ kind: 'damage', target: 'opponent', amount: 3 }], say: 'Bolt!' });
    expect('action' in r && r.action).toMatchObject({ type: 'cast_spell', targets: '', plan: '', effects: [{ kind: 'damage', target: 'opponent', amount: 3, zone: null, tapped: null }] });
  });

  it('reports malformed moves so Claude can retry', () => {
    expect(parseAction('attack', { attacker_ids: 'c1' })).toEqual({ problem: 'attack needs a valid "attacker_ids"' });
    expect('problem' in parseAction('cast_spell', { card_id: 'c1', effects: [{ kind: 'explode' }] })).toBe(true);
    expect('problem' in parseAction('concede', {})).toBe(true);
  });
});

import { cardsOf, createToken, draw as drawCard, moveCard, putOnBottom, putOnTop, shuffleLibrary } from '../game/engine';

describe('putOnTop', () => {
  it('makes the card the next draw, even after a shuffle', () => {
    const g = start();
    const target = g.cards.find((c) => c.owner === 'you' && c.zone === 'library' && c.name === 'Lightning Bolt')!;
    const next = drawCard(putOnTop(shuffleLibrary(g, 'you', rand), target.id), 'you');
    expect(next.cards.find((c) => c.id === target.id)!.zone).toBe('hand');
  });
});

describe('putOnBottom', () => {
  it('puts a card last in its owner\'s library, from any zone, and tokens cease to exist', () => {
    const g = start();
    const fromHand = cardsOf(g, 'you', 'hand')[0];
    let next = putOnBottom(g, fromHand.id);
    expect(cardsOf(next, 'you', 'library').at(-1)!.id).toBe(fromHand.id);
    expect(cardsOf(next, 'you', 'hand')).toHaveLength(6);
    // Claude's card goes to Claude's library, not yours.
    const theirs = cardsOf(next, 'ai', 'hand')[0];
    next = putOnBottom(moveCard(next, theirs.id, 'exile'), theirs.id);
    expect(cardsOf(next, 'ai', 'library').at(-1)!.id).toBe(theirs.id);
    // It's drawn last: the top card doesn't change.
    expect(cardsOf(next, 'you', 'library')[0].id).toBe(cardsOf(g, 'you', 'library')[0].id);
    const withToken = createToken(next, 'you', { name: 'Soldier', power: 1, toughness: 1, type: 'Token Creature' });
    const token = withToken.cards.at(-1)!;
    expect(putOnBottom(withToken, token.id).cards.some((c) => c.id === token.id)).toBe(false);
  });
});

const fx = (e: Partial<Effect> & { kind: Effect['kind'] }): Effect => ({ target: null, amount: null, zone: null, name: null, power: null, toughness: null, tapped: null, filter: null, rest: null, ...e });
/** Claude's library with these cards on top, in this order. */
function stack(g: GameState, names: string[]): { g: GameState; ids: string[] } {
  const ids: string[] = [];
  let next = g;
  for (const n of names) {
    const c = cardsOf(next, 'ai', 'library').find((x) => x.name === n && !ids.includes(x.id))!;
    ids.push(c.id);
  }
  for (const id of [...ids].reverse()) next = putOnTop(next, id);
  return { g: next, ids };
}
const cast = (effects: Effect[]) => ({ type: 'cast_spell' as const, card_id: 'none', tap_ids: [], targets: '', effects, say: '', plan: '' });

describe('digging into the library', () => {
  it('reveals until a land (Abundant Harvest): land to hand, the rest to the bottom', () => {
    const { g, ids } = stack(endTurn(start()), ['Lightning Bolt', 'Grizzly Bears', 'Mountain']);
    const hand = cardsOf(g, 'ai', 'hand').length;
    const next = applyAction(g, cast([fx({ kind: 'reveal_until', target: 'me', filter: 'land' })]), db);
    expect(next.cards.find((c) => c.id === ids[2])!.zone).toBe('hand');
    expect(cardsOf(next, 'ai', 'hand')).toHaveLength(hand + 1);
    const lib = cardsOf(next, 'ai', 'library');
    expect(lib.slice(-2).map((c) => c.id).sort()).toEqual([ids[0], ids[1]].sort());
    expect(next.log.at(-1)!.text).toMatch(/reveals Lightning Bolt, Grizzly Bears, Mountain; puts Mountain into hand/);
  });

  it('stops at a nonland under a mana value cap (cascade) and handles finding nothing', () => {
    const { g, ids } = stack(endTurn(start()), ['Mountain', 'Grizzly Bears', 'Lightning Bolt']);
    const next = applyAction(g, cast([fx({ kind: 'reveal_until', target: 'me', filter: 'nonland', amount: 1, zone: 'exile' })]), db);
    expect(next.cards.find((c) => c.id === ids[2])!.zone).toBe('exile');
    const empty = { ...g, cards: g.cards.filter((c) => !(c.owner === 'ai' && c.zone === 'library' && c.name !== 'Mountain')) };
    const none = applyAction(empty, cast([fx({ kind: 'reveal_until', target: 'me', filter: 'creature' })]), db);
    expect(cardsOf(none, 'ai', 'library')).toHaveLength(cardsOf(empty, 'ai', 'library').length);
    expect(none.log.at(-1)!.text).toMatch(/finds no creature card/);
  });

  it('look shows Claude the cards, and arrange places them (scry 2, Impulse)', () => {
    const { g, ids } = stack(endTurn(start()), ['Mountain', 'Lightning Bolt', 'Grizzly Bears']);
    const looking = applyAction(g, cast([fx({ kind: 'look', target: 'me', amount: 3, name: 'Impulse' })]), db);
    expect(looking.pending?.ids).toEqual(ids);
    expect(boardPrompt(looking, db)).toContain(`[${ids[1]}] Lightning Bolt`);
    expect(windowPrompt(looking, 'resolve', db)).toMatch(/arrange/);
    const move = parseAction('arrange', { moves: [{ card_id: ids[1], to: 'hand' }, { card_id: ids[2], to: 'library_top' }, { card_id: ids[0], to: 'library_bottom' }], say: '', plan: '' });
    if (!('action' in move)) throw new Error(move.problem);
    expect(badReferences(looking, move.action)).toEqual([]);
    expect(warnings(looking, move.action, db, 'resolve')).toEqual([]);
    // You see counts for hidden zones, not Claude's cards.
    expect(describeMove(looking, move.action)).not.toMatch(/Lightning Bolt|Grizzly Bears|Mountain/);
    const done = applyAction(looking, move.action, db);
    expect(done.pending).toBeUndefined();
    expect(done.cards.find((c) => c.id === ids[1])!.zone).toBe('hand');
    expect(cardsOf(done, 'ai', 'library')[0].id).toBe(ids[2]);
    expect(cardsOf(done, 'ai', 'library').at(-1)!.id).toBe(ids[0]);
  });

  it("arrange can't touch library cards Claude isn't looking at, and flags cards left unplaced", () => {
    const { g, ids } = stack(endTurn(start()), ['Mountain', 'Lightning Bolt']);
    const looking = applyAction(g, cast([fx({ kind: 'look', target: 'me', amount: 1 })]), db);
    const peek = parseAction('arrange', { moves: [{ card_id: ids[1], to: 'hand' }], say: '', plan: '' });
    if (!('action' in peek)) throw new Error(peek.problem);
    expect(badReferences(looking, peek.action)).toHaveLength(1);
    expect(warnings(looking, peek.action, db, 'resolve')[0]).toMatch(/1 of the cards Claude looked at isn't placed/);
  });

  it('Brainstorm: draw 3, then put two cards from hand on top, first listed on top', () => {
    const g = endTurn(start());
    const drew = applyAction(g, cast([fx({ kind: 'draw', target: 'me', amount: 3 }), fx({ kind: 'look', target: 'me', amount: 0, name: 'Brainstorm' })]), db);
    expect(drew.pending).toEqual({ source: 'Brainstorm', ids: [] });
    const [a, b] = cardsOf(drew, 'ai', 'hand');
    const done = applyAction(drew, { type: 'arrange', moves: [{ card_id: a.id, to: 'library_top' }, { card_id: b.id, to: 'library_top' }], say: '', plan: '' }, db);
    expect(cardsOf(done, 'ai', 'library').slice(0, 2).map((c) => c.id)).toEqual([a.id, b.id]);
  });

  it('parses the new effect fields and rejects unknown destinations', () => {
    const r = parseAction('cast_spell', { card_id: 'c1', effects: [{ kind: 'reveal_until', filter: 'land', rest: 'bottom_random' }] });
    expect('action' in r && r.action.type === 'cast_spell' && r.action.effects[0]).toMatchObject({ kind: 'reveal_until', filter: 'land', rest: 'bottom_random' });
    expect('problem' in parseAction('arrange', { moves: [{ card_id: 'c1', to: 'sideboard' }] })).toBe(true);
  });
});

