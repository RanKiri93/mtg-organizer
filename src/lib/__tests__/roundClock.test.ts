import { describe, expect, it } from 'vitest';
import { clockEnd, clockFace, loadClock, loadLength, shiftClock, storeClock, storeLength, untilNextTick } from '../roundClock';

const T = 1_800_000_000_000;
const MIN = 60_000;

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('round clock', () => {
  const end = clockEnd(50, T);

  it('counts down, stands out near the end, then shows how long ago time was called', () => {
    expect(clockFace(end, T)).toEqual({ phase: 'running', text: '50:00' });
    expect(clockFace(end, T + 400)).toEqual({ phase: 'running', text: '50:00' });
    expect(clockFace(end, T + 1000)).toEqual({ phase: 'running', text: '49:59' });
    expect(clockFace(end, end - 5 * MIN)).toEqual({ phase: 'ending', text: '5:00' });
    expect(clockFace(end, end - 1)).toEqual({ phase: 'ending', text: '0:01' });
    expect(clockFace(end, end)).toEqual({ phase: 'over', text: 'Time +0:00' });
    expect(clockFace(end, end + 130_000)).toEqual({ phase: 'over', text: 'Time +2:10' });
    expect(clockFace(end, end + 600 * MIN)).toEqual({ phase: 'over', text: 'Time' });
  });

  it('ticks exactly when the shown time changes, before and after the end', () => {
    for (const now of [T, T + 400, end - 1, end, end + 300]) {
      const wait = untilNextTick(end, now);
      expect(wait).toBeGreaterThan(0);
      expect(clockFace(end, now + wait).text).not.toBe(clockFace(end, now).text);
      expect(clockFace(end, now + wait - 1).text).toBe(clockFace(end, now).text);
    }
  });

  it('can be moved to match the wall, and an extension after time gives the full minutes', () => {
    expect(shiftClock(end, -1, T)).toBe(end - MIN);
    expect(shiftClock(end, 5, T)).toBe(end + 5 * MIN);
    expect(clockFace(shiftClock(end, 5, end + 90_000), end + 90_000).text).toBe('5:00');
  });

  it('is kept per deck and forgotten when turned off', () => {
    const s = memory();
    storeClock('a', end, s);
    expect([loadClock('a', s), loadClock('b', s)]).toEqual([end, undefined]);
    storeClock('a', undefined, s);
    expect(loadClock('a', s)).toBeUndefined();
    s.setItem('round-clock:a', 'garbage');
    expect(loadClock('a', s)).toBeUndefined();
  });

  it('remembers the last length, but only one that is offered', () => {
    const s = memory();
    expect(loadLength(s)).toBeUndefined();
    storeLength(50, s);
    expect(loadLength(s)).toBe(50);
    s.setItem('round-clock-length', '7');
    expect(loadLength(s)).toBeUndefined();
  });
});
