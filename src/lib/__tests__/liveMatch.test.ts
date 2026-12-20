import { describe, expect, it } from 'vitest';
import type { SideboardGuide } from '../../data/db';
import {
  changeLife,
  currentGame,
  endGame,
  guideFor,
  isDecided,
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
  type LiveMatch,
} from '../liveMatch';

const T = 1_000_000;
const match = (bestOf: 1 | 3 = 3) => newMatch({ opponent: ' Living  End ', bestOf, start: 'play' }, T);
const trail = (m: LiveMatch, who: 'me' | 'them') => lifeTrail(currentGame(m)!, who);

describe('life totals', () => {
  it('writes quick taps as one change and later ones on a new line', () => {
    let m = match();
    for (const at of [0, 200, 400]) m = changeLife(m, 'them', -1, T + at);
    m = changeLife(m, 'them', -1, T + 10_000);
    expect(trail(m, 'them')).toEqual([20, 17, 16]);
    expect(trail(m, 'me')).toEqual([20]);
  });

  it('keeps the two players apart, even for taps close together', () => {
    let m = changeLife(match(), 'me', -1, T);
    m = changeLife(m, 'them', -1, T + 10);
    m = changeLife(m, 'me', -1, T + 20);
    expect(trail(m, 'me')).toEqual([20, 19, 18]);
    expect(trail(m, 'them')).toEqual([20, 19]);
  });

  it('undoes the last change, and forgets a slip tapped straight back', () => {
    const one = changeLife(match(), 'me', -5, T);
    expect(trail(undoLife(changeLife(one, 'them', -3, T)), 'them')).toEqual([20]);
    expect(trail(undoLife(one), 'me')).toEqual([20]);
    expect(undoLife(undoLife(one)).games).toHaveLength(1);
    expect(trail(changeLife(one, 'me', 5, T + 100), 'me')).toEqual([20]);
  });

  it('suggests how the game ended once someone is at zero', () => {
    const me = changeLife(match(), 'me', -20, T);
    expect(likelyResult(currentGame(match())!)).toBeUndefined();
    expect(likelyResult(currentGame(me)!)).toBe('lost');
    expect(likelyResult(currentGame(changeLife(match(), 'them', -21, T))!)).toBe('won');
    expect(likelyResult(currentGame(changeLife(me, 'them', -20, T))!)).toBe('drawn');
  });
});

describe('games in a match', () => {
  it('plays a best of three to two wins, and logs who started game one', () => {
    let m = endGame(match(), 'won');
    expect(isDecided(m)).toBe(false);
    expect(nextStart(m)).toBe('draw');
    m = endGame(startGame(m, 'draw'), 'lost');
    expect(nextStart(m)).toBe('play');
    m = endGame(startGame(m, 'play'), 'won');
    expect(isDecided(m)).toBe(true);
    expect(toResult(m, ' close one ')).toEqual({ id: m.id, at: T, opponent: 'Living End', won: 2, lost: 1, note: 'close one', start: 'play', gameOne: 'won' });
  });

  it('counts a drawn game for nobody', () => {
    const m = endGame(match(1), 'drawn');
    expect(score(m)).toEqual({ won: 0, lost: 0 });
    expect(isDecided(m)).toBe(false);
    expect(nextStart(m)).toBe('play');
    const over = endGame(startGame(m), 'lost');
    expect(isDecided(over)).toBe(true);
    expect(toResult(over, '')).toMatchObject({ won: 0, lost: 1, gameOne: 'drawn' });
  });

  it('goes back into a game ended by mistake, life totals and all', () => {
    const playing = changeLife(match(), 'them', -3, T);
    expect(reopenGame(endGame(playing, 'won'))).toEqual(playing);
    expect(reopenGame(playing)).toBe(playing);
  });

  it('ignores life taps between games and never starts a game on top of another', () => {
    const over = endGame(match(), 'won');
    expect(changeLife(over, 'me', -1, T)).toBe(over);
    expect(startGame(match()).games).toHaveLength(1);
  });

  it('names an opponent left blank and leaves out an unknown start', () => {
    const r = toResult(endGame(newMatch({ opponent: ' ', bestOf: 1 }, T), 'won'), '');
    expect(r.opponent).toBe('Unknown deck');
    expect(r).not.toHaveProperty('start');
  });

  it('finds the sideboard plan however the opponent is typed', () => {
    const guides = [{ id: 'g', opponent: 'Living End', in: [], out: [], notes: '' }] satisfies SideboardGuide[];
    expect(guideFor(guides, ' living  end')?.id).toBe('g');
    expect(guideFor(guides, '')).toBeUndefined();
  });
});

describe('keeping an unfinished match', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  };

  it('comes back exactly as it was, per deck, until forgotten', () => {
    const store = memory();
    const m = changeLife(match(), 'me', -2, T);
    expect(storeMatch('a', m, store)).toBe(true);
    expect(loadMatch('a', store)).toEqual(m);
    expect(loadMatch('b', store)).toBeUndefined();
    storeMatch('a', undefined, store);
    expect(loadMatch('a', store)).toBeUndefined();
  });

  it('starts fresh when what was stored can’t be read, and says when storing fails', () => {
    const store = memory();
    for (const bad of ['{', '{}', '[]', '{"id":"x","startedAt":1,"opponent":"","games":[null]}']) {
      store.setItem('live-match:a', bad);
      expect(loadMatch('a', store)).toBeUndefined();
    }
    const full = {
      ...store,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(storeMatch('a', match(), full)).toBe(false);
  });
});
