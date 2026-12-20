import { describe, expect, it } from 'vitest';
import { keepHand, newGame, setLife, type CardDb, type GameState } from '../game/engine';
import { KEPT_UNDO, gameDeck, loadGame, storeGame, type KeptGame } from '../game/keptGame';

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

const db: CardDb = new Map();
const main = [{ name: 'Mountain', quantity: 60 }];
const table = (): GameState => keepHand(newGame(main, main, db, 'you'));
const kept = (over: Partial<KeptGame> = {}): KeptGame => ({
  deck: { id: 'a', name: 'Burn', main },
  opponent: { id: 'b', name: 'Elves', main },
  game: table(),
  past: [],
  spent: 0.42,
  moves: 9,
  autoAccept: true,
  at: 5,
  ...over,
});

describe('keeping a game against Claude', () => {
  it('brings back the whole table, per deck, until it is forgotten', () => {
    const store = memory();
    const g = kept({ past: [table()], resume: 'respond' });
    expect(storeGame('a', g, store)).toBe(true);
    expect(loadGame('a', store)).toEqual(g);
    expect(loadGame('b', store)).toBeUndefined();
    storeGame('a', undefined, store);
    expect(loadGame('a', store)).toBeUndefined();
  });

  it("keeps Claude's unanswered proposal, so it isn't paid for twice", () => {
    const store = memory();
    const waiting: KeptGame['waiting'] = { window: 'main', proposal: { action: { type: 'pass', say: 'Go.', plan: '' }, warnings: ['odd'] } };
    storeGame('a', kept({ waiting }), store);
    expect(loadGame('a', store)!.waiting).toEqual(waiting);
    storeGame('a', kept({ waiting: { window: 'block' } }), store);
    expect(loadGame('a', store)!.waiting).toEqual({ window: 'block' });
  });

  it('keeps only the latest undo steps', () => {
    const store = memory();
    const base = table();
    const past = Array.from({ length: KEPT_UNDO + 5 }, (_, i) => setLife(base, 'you', i));
    storeGame('a', kept({ past }), store);
    expect(loadGame('a', store)!.past.map((g) => g.players.you.life)).toEqual(past.slice(-KEPT_UNDO).map((g) => g.players.you.life));
  });

  it('gives up the undo steps before the game when storage is nearly full', () => {
    const g = kept({ past: [table(), table()] });
    const store = memory(JSON.stringify({ ...g, past: [] }).length);
    expect(storeGame('a', g, store)).toBe(true);
    expect(loadGame('a', store)).toEqual({ ...g, past: [] });
    expect(storeGame('a', g, memory(10))).toBe(false);
  });

  it('copies only what the game needs of a deck', () => {
    const deck = { id: 'a', name: 'Burn', main, side: [], gamePlan: 'Face' };
    expect(gameDeck(deck)).toEqual({ id: 'a', name: 'Burn', main });
  });

  it('ignores what it cannot read', () => {
    const store = memory();
    const g = kept();
    for (const bad of ['{', 'null', '{}', JSON.stringify({ ...g, game: { ...g.game, players: {} } }), JSON.stringify({ ...g, past: [1] }), JSON.stringify({ ...g, waiting: { window: 'nap' } })]) {
      store.setItem('claude-game:a', bad);
      expect(loadGame('a', store)).toBeUndefined();
    }
  });
});
