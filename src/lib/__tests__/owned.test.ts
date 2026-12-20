import { describe, expect, it } from 'vitest';
import { OwnedMap, deckShortfall } from '../owned';

const e = (name: string, quantity: number) => ({ name, quantity });

describe('deckShortfall', () => {
  it('never counts one owned copy for both boards, and serves the main deck first', () => {
    const s = deckShortfall([e('Abrade', 2)], [e('Abrade', 2)], new OwnedMap([e('Abrade', 3)]));
    expect(s.have).toBe(3);
    expect(s.main.get('Abrade')).toBe(0);
    expect(s.side.get('Abrade')).toBe(1);
  });

  it('matches any spelling, and reports cards not owned at all', () => {
    const s = deckShortfall([e('Fire', 2), e('Consider', 4)], [e('Fire // Ice', 1)], new OwnedMap([e('Fire // Ice', 2), e('Opt', 4)]));
    expect(s.have).toBe(2);
    expect(s.main).toEqual(new Map([['Fire', 0], ['Consider', 4]]));
    expect(s.side.get('Fire // Ice')).toBe(1);
  });
});
