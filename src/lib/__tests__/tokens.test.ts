import { describe, expect, it } from 'vitest';
import { createTokenCards, inZone, moveTo, mutateTargets, newGame } from '../playtest';
import type { Card } from '../scryfall';
import type { ResolvedEntry } from '../stats';
import { deckTokens, tokenIdsOf, tokenLabel } from '../tokens';

const token = (id: string, oracleId: string, name: string, typeLine: string, pt?: [string, string]) =>
  ({ id, oracleId, name, typeLine, power: pt?.[0], toughness: pt?.[1] }) as Card;
const treasureA = token('t1', 'treasure', 'Treasure', 'Token Artifact — Treasure');
const treasureB = token('t2', 'treasure', 'Treasure', 'Token Artifact — Treasure');
const shaman = token('g', 'shaman', 'Goblin Shaman', 'Token Creature — Goblin Shaman', ['2', '1']);
const soldier = token('s', 'soldier', 'Human Soldier', 'Token Creature — Human Soldier', ['1', '1']);
const known = new Map([treasureA, treasureB, shaman].map((c) => [c.id, c]));

const entry = (name: string, tokenIds?: string[]): ResolvedEntry => ({ name, quantity: 4, card: { name, typeLine: 'Enchantment', tokenIds } as Card });
const deck = [entry('Fable', ['t1', 'g']), entry('Ragavan', ['t2']), entry('Mountain'), { name: 'Not looked up', quantity: 1 }];

describe('deckTokens', () => {
  it('lists a token once, however many sets its makers come from', () => {
    expect(tokenIdsOf(deck)).toEqual(['t1', 'g', 't2']);
    expect(deckTokens(deck, known).map((t) => [tokenLabel(t.card), t.makers])).toEqual([
      ['Goblin Shaman 2/1', ['Fable']],
      ['Treasure', ['Fable', 'Ragavan']],
    ]);
  });

  it('leaves out tokens that are not looked up yet', () => {
    expect(deckTokens(deck, new Map())).toEqual([]);
  });
});

describe('tokens on the playtest board', () => {
  const start = newGame([{ name: 'Forest', quantity: 10 }], true);

  it('makes separate copies that vanish when they leave the battlefield', () => {
    const g = createTokenCards(start, shaman, 2);
    const [a, b] = inZone(g, 'battlefield');
    expect(a.uid).not.toBe(b.uid);
    expect(a.entry.card).toBe(shaman);
    const after = moveTo(g, a.uid, 'graveyard');
    expect(inZone(after, 'graveyard')).toEqual([]);
    expect(inZone(after, 'battlefield').map((c) => c.uid)).toEqual([b.uid]);
  });

  it('offers only non-Human creature tokens to mutate onto', () => {
    const g = [treasureA, soldier, shaman].reduce((s, c) => createTokenCards(s, c), start);
    expect(mutateTargets(g, 'other').map((c) => c.entry.name)).toEqual(['Goblin Shaman 2/1']);
  });
});
