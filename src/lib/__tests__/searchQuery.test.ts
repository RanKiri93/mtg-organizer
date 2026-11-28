import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, activeCount, buildQuery } from '../searchQuery';

const q = (over: Partial<typeof EMPTY_FILTERS>) => buildQuery({ ...EMPTY_FILTERS, ...over });

describe('buildQuery', () => {
  it('is empty with no filters', () => {
    expect(q({})).toBe('');
    expect(activeCount(EMPTY_FILTERS)).toBe(0);
  });

  it('combines name, text, types and roles', () => {
    expect(q({ name: 'bolt', text: 'any target', types: ['instant', 'sorcery'], roles: ['burn'] })).toBe('bolt o:"any target" (t:instant or t:sorcery) otag:burn');
  });

  it('maps color modes and deck identity', () => {
    expect(q({ colors: ['U', 'R'], colorMode: 'exactly' })).toBe('c=ur');
    expect(q({ colors: ['R'], colorMode: 'including' })).toBe('c>=r');
    expect(q({ colors: ['C'] })).toBe('c:c');
    expect(q({ fitColors: ['U', 'R'], format: 'modern' })).toBe('id<=ur f:modern -o:commander');
    expect(q({ fitColors: [] })).toBe('id<=c');
  });

  it('handles mana value ranges, stats, price and set', () => {
    expect(q({ mvMin: '2', mvMax: '2' })).toBe('mv=2');
    expect(q({ mvMin: '1', mvMax: '3', powMin: '3', maxPrice: '5', set: 'MH3', rarities: ['rare', 'mythic'] })).toBe('mv>=1 mv<=3 pow>=3 (r:rare or r:mythic) usd<=5 e:mh3');
    expect(q({ format: 'other', extra: 'keyword:flash' })).toBe('keyword:flash');
  });

  it('counts set filters but not the defaults', () => {
    expect(activeCount({ ...EMPTY_FILTERS, format: 'modern', fitColors: ['R'], types: ['land'], mvMax: '2' })).toBe(2);
  });
});
