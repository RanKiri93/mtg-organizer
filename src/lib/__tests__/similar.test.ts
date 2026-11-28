import { describe, expect, it } from 'vitest';
import { similarQuery } from '../similar';
import type { Card } from '../scryfall';

const card = (over: Partial<Card>): Card => ({
  key: '', id: '', oracleId: '', name: 'X', manaCost: '', cmc: 1, typeLine: 'Instant', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});

describe('similarQuery', () => {
  it('maps a cantrip, a counter and a burn spell to oracle tags', () => {
    expect(similarQuery(card({ name: 'Consider', oracleText: 'Surveil 1. Draw a card.' }), ['U', 'R'], 'modern')).toBe('otag:cantrip mv<=2 id<=ur f:modern -!"Consider"');
    expect(similarQuery(card({ name: 'Counterspell', cmc: 2, oracleText: 'Counter target spell.' }), ['U'], 'modern')).toBe('otag:counterspell mv<=3 id<=u f:modern -!"Counterspell"');
    expect(similarQuery(card({ name: 'Lightning Bolt', oracleText: 'Lightning Bolt deals 3 damage to any target.' }), ['R'], 'pioneer')).toContain('otag:burn');
  });

  it('looks for nonbasic lands that make the same colors', () => {
    expect(similarQuery(card({ name: 'Steam Vents', typeLine: 'Land — Island Mountain', cmc: 0, colors: [] }), ['U', 'R'], 'modern')).toBe('t:land -t:basic (produces:u or produces:r) id<=ur f:modern -!"Steam Vents"');
  });

  it('falls back to type and mana value, and searches split cards by front name', () => {
    expect(similarQuery(card({ name: 'Fire // Ice', cmc: 4, typeLine: 'Instant // Instant', oracleText: 'Fire deals 2 damage divided as you choose' }), ['U', 'R'], 'other')).toBe('t:instant mv=4 id<=ur -!"Fire"');
  });
});
