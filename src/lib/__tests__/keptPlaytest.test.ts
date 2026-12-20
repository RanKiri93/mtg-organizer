import { describe, expect, it } from 'vitest';
import { KEPT_UNDO, loadPlaytest, playsList, storePlaytest } from '../keptPlaytest';
import { createTokenCards, inZone, moveTo, mutate, newGame, nextTurn, type Game } from '../playtest';
import type { Card } from '../scryfall';
import type { ResolvedEntry } from '../stats';

function memory(limit = Infinity) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new Error('QuotaExceededError');
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
  };
}

const card = (name: string, typeLine: string): Card => ({
  key: name.toLowerCase(), id: name, oracleId: name, name, manaCost: '', cmc: 2, typeLine, oracleText: 'Mutate {G}', image: `${name}.jpg`,
  colors: [], colorIdentity: [], legalities: { modern: 'legal' }, priceUsd: 3, fetchedAt: 0,
});
const entries: ResolvedEntry[] = [
  { name: 'Wolf', quantity: 8, card: card('Wolf', 'Creature — Wolf') },
  { name: 'Forest', quantity: 12, card: card('Forest', 'Basic Land — Forest') },
  { name: 'Not on Scryfall', quantity: 1 },
];
const deal = (): Game => newGame(entries, false);
const uids = (g: Game) => g.cards.map((c) => [c.uid, c.zone, c.entry.name, c.entry.card?.image]);

describe('keeping a goldfish game', () => {
  it('brings back the board, library order, pictures and undo, per deck, until forgotten', () => {
    const store = memory();
    const start = deal();
    const played = moveTo(nextTurn(start), inZone(start, 'hand')[0].uid, 'battlefield');
    const game = { ...createTokenCards(played, card('Saproling', 'Token Creature — Saproling'), 2), plan: 'p', life: 17 };
    expect(storePlaytest('a', { game, past: [start, played] }, store)).toBe(true);
    const back = loadPlaytest('a', store)!;
    expect(uids(back.game)).toEqual(uids(game));
    expect([back.game.turn, back.game.life, back.game.plan, back.game.drawFirst]).toEqual([1, 17, 'p', undefined]);
    expect(back.past.map(uids)).toEqual([start, played].map(uids));
    expect(back.past[0].drawFirst).toBe(true);
    expect(loadPlaytest('b', store)).toBeUndefined();
    storePlaytest('a', undefined, store);
    expect(loadPlaytest('a', store)).toBeUndefined();
  });

  it('keeps mutated piles together', () => {
    const store = memory();
    let g = deal();
    const [a, b] = g.cards.filter((c) => c.entry.name === 'Wolf');
    g = mutate(moveTo(g, b.uid, 'battlefield'), a.uid, b.uid, 'over');
    storePlaytest('a', { game: g, past: [] }, store);
    const back = loadPlaytest('a', store)!.game;
    expect(inZone(back, 'battlefield')[0].merged!.map((c) => [c.uid, c.entry.card?.name])).toEqual([[b.uid, 'Wolf']]);
    expect(playsList(back, entries)).toBe(true);
  });

  it('keeps the latest undo steps, and gives them up before the board when storage is nearly full', () => {
    const past = Array.from({ length: KEPT_UNDO + 5 }, (_, life) => ({ ...deal(), life }));
    const kept = { game: deal(), past };
    const store = memory();
    storePlaytest('a', kept, store);
    expect(loadPlaytest('a', store)!.past.map((g) => g.life)).toEqual(past.slice(-KEPT_UNDO).map((g) => g.life));
    const small = memory(10_000);
    expect(storePlaytest('a', kept, small)).toBe(true);
    expect(loadPlaytest('a', small)!.past).toEqual([]);
    expect(storePlaytest('a', kept, memory(10))).toBe(false);
  });

  it('knows when the list has changed, ignoring tokens', () => {
    const g = createTokenCards(deal(), card('Saproling', 'Token Creature — Saproling'));
    expect(playsList(g, entries)).toBe(true);
    expect(playsList(g, [...entries].reverse())).toBe(true);
    expect(playsList(g, entries.slice(1))).toBe(false);
    expect(playsList(g, [...entries, { name: 'Giant Growth', quantity: 1 }])).toBe(false);
    expect(playsList(g, entries.map((e) => (e.name === 'Wolf' ? { ...e, quantity: 7 } : e)))).toBe(false);
  });

  it('ignores what it cannot read', () => {
    const store = memory();
    storePlaytest('a', { game: deal(), past: [] }, store);
    const good = JSON.parse(store.getItem('goldfish:a')!);
    for (const bad of ['{', 'null', '{}', JSON.stringify({ ...good, past: [1] }), JSON.stringify({ ...good, game: { ...good.game, cards: [{}] } }), JSON.stringify({ ...good, game: { ...good.game, life: undefined } })]) {
      store.setItem('goldfish:a', bad);
      expect(loadPlaytest('a', store)).toBeUndefined();
    }
  });
});
