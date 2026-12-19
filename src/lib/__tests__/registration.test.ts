import { describe, expect, it } from 'vitest';
import { PLAYER_STORAGE, loadPlayerDetails, savePlayerDetails, sheetDate } from '../registration';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('player details on the registration sheet', () => {
  it('starts blank', () => {
    expect(loadPlayerDetails(memory())).toEqual({ name: '', playerId: '', event: '' });
  });

  it('remembers what was saved', () => {
    const store = memory();
    savePlayerDetails({ name: 'Jace Beleren', playerId: '1234567890', event: 'FNM Modern' }, store);
    expect(loadPlayerDetails(store)).toEqual({ name: 'Jace Beleren', playerId: '1234567890', event: 'FNM Modern' });
  });

  it('ignores anything extra passed in', () => {
    const store = memory();
    savePlayerDetails({ name: 'A', playerId: 'B', event: 'C', date: 'today' } as never, store);
    expect(JSON.parse(store.data.get(PLAYER_STORAGE)!)).toEqual({ name: 'A', playerId: 'B', event: 'C' });
  });

  it('falls back to blanks for damaged or odd saved data', () => {
    expect(loadPlayerDetails(memory({ [PLAYER_STORAGE]: '{not json' }))).toEqual({ name: '', playerId: '', event: '' });
    expect(loadPlayerDetails(memory({ [PLAYER_STORAGE]: '"text"' }))).toEqual({ name: '', playerId: '', event: '' });
    expect(loadPlayerDetails(memory({ [PLAYER_STORAGE]: '{"name":42,"event":"RCQ"}' }))).toEqual({ name: '', playerId: '', event: 'RCQ' });
  });

  it('copes with storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadPlayerDetails(broken)).toEqual({ name: '', playerId: '', event: '' });
    expect(() => savePlayerDetails({ name: 'A', playerId: '', event: '' }, broken)).not.toThrow();
  });

  it('writes the date with the month as a word', () => {
    expect(sheetDate(new Date(2026, 11, 19))).toBe('19 Dec 2026');
  });
});
