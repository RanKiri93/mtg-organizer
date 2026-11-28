import { describe, expect, it } from 'vitest';
import type { Card } from '../scryfall';
import { beginTurn, declareAttackers, declareBlocks, endTurn, keepHand, newGame, resolveCombat, type CardDb, type GameState } from '../game/engine';
import { applyAction, badReferences, warnings } from '../game/actions';
import { boardPrompt } from '../game/claude';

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

    const cast = { type: 'cast_spell' as const, card_id: bolt.id, tap_ids: [land.id], targets: '', say: '', plan: '', effects: [{ kind: 'damage' as const, target: 'opponent', amount: 3, zone: null, name: null, power: null, toughness: null, tapped: null }] };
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

import { parseAction } from '../game/claude';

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

import { draw as drawCard, putOnTop, shuffleLibrary } from '../game/engine';

describe('putOnTop', () => {
  it('makes the card the next draw, even after a shuffle', () => {
    const g = start();
    const target = g.cards.find((c) => c.owner === 'you' && c.zone === 'library' && c.name === 'Lightning Bolt')!;
    const next = drawCard(putOnTop(shuffleLibrary(g, 'you', rand), target.id), 'you');
    expect(next.cards.find((c) => c.id === target.id)!.zone).toBe('hand');
  });
});
