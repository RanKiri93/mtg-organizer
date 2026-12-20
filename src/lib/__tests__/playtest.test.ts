import { describe, expect, it } from 'vitest';
import { arrangeTop, canMutate, createToken, draw, inZone, library, makeTop, mill, moveTo, mutate, mutateTargets, newGame, nextTurn, pieces, shuffle, splitOff, tutor, update, type Game } from '../playtest';
import type { Card } from '../scryfall';
import type { ResolvedEntry } from '../stats';

const entries: ResolvedEntry[] = [
  { name: 'Forest', quantity: 10 },
  { name: 'Llanowar Elves', quantity: 4 },
  { name: 'Giant Growth', quantity: 6 },
];
const game = (): Game => newGame(entries, true, 0, () => 0.5);
const names = (g: Game) => library(g).map((c) => c.uid);

describe('playtest board', () => {
  it('deals seven and keeps both life totals', () => {
    const g = game();
    expect(inZone(g, 'hand')).toHaveLength(7);
    expect(library(g)).toHaveLength(13);
    expect([g.life, g.opponentLife]).toEqual([20, 20]);
  });

  it('puts cards on the top or bottom of the library', () => {
    const g = game();
    const c = inZone(g, 'hand')[0];
    expect(library(moveTo(g, c.uid, 'library', 'top'))[0].uid).toBe(c.uid);
    expect(library(moveTo(g, c.uid, 'library', 'bottom')).at(-1)!.uid).toBe(c.uid);
  });

  it('draws and mills from the top', () => {
    const g = game();
    const [a, b] = library(g);
    expect(inZone(draw(g), 'hand').map((c) => c.uid)).toContain(a.uid);
    expect(inZone(mill(g, 2), 'graveyard').map((c) => c.uid)).toEqual([a.uid, b.uid]);
  });

  it('shuffles only the library', () => {
    const g = game();
    let i = 0;
    const s = shuffle(g, () => [0.1, 0.9, 0.3, 0.7][i++ % 4]);
    expect(inZone(s, 'hand')).toEqual(inZone(g, 'hand'));
    expect(new Set(names(s))).toEqual(new Set(names(g)));
  });

  it('tutors a card out, shuffling first, and can put it on top', () => {
    const g = game();
    const target = library(g)[5];
    const toHand = tutor(g, target.uid, 'hand', { shuffle: true });
    expect(inZone(toHand, 'hand').map((c) => c.uid)).toContain(target.uid);
    expect(library(toHand)).toHaveLength(12);
    const toTop = tutor(g, target.uid, 'library', { shuffle: true });
    expect(library(toTop)[0].uid).toBe(target.uid);
    expect(library(toTop)).toHaveLength(13);
  });

  it('arranges the top cards: order kept, some to the bottom or elsewhere', () => {
    const g = game();
    const [a, b, c] = library(g);
    const next = arrangeTop(g, [
      { uid: c.uid, to: 'top' },
      { uid: a.uid, to: 'bottom' },
      { uid: b.uid, to: 'graveyard' },
    ]);
    expect(library(next)[0].uid).toBe(c.uid);
    expect(library(next).at(-1)!.uid).toBe(a.uid);
    expect(inZone(next, 'graveyard').map((x) => x.uid)).toEqual([b.uid]);
    expect(library(next)).toHaveLength(12);
  });

  it('resets flips and counters when a card leaves play, and tokens vanish', () => {
    let g = createToken(game(), 'Saproling', '1/1');
    const token = inZone(g, 'battlefield')[0];
    expect(token.entry.name).toBe('Saproling 1/1');
    g = update(g, token.uid, { counters: 2, tapped: true });
    expect(inZone(moveTo(g, token.uid, 'lands'), 'lands')[0].counters).toBe(2);
    expect(moveTo(g, token.uid, 'graveyard').cards.some((c) => c.uid === token.uid)).toBe(false);

    const elf = inZone(g, 'hand')[0];
    g = update(moveTo(g, elf.uid, 'battlefield'), elf.uid, { flipped: true, counters: 1 });
    const back = inZone(moveTo(g, elf.uid, 'hand'), 'hand').find((c) => c.uid === elf.uid)!;
    expect([back.flipped, back.counters]).toEqual([false, 0]);
  });

  it('mutates over and under, and the pile moves as one', () => {
    const creature = (name: string, typeLine: string, oracleText = ''): Card =>
      ({ key: name.toLowerCase(), id: name, oracleId: name, name, manaCost: '', cmc: 2, typeLine, oracleText, colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0 }) as Card;
    const deck: ResolvedEntry[] = [
      { name: 'Gemrazer', quantity: 1, card: creature('Gemrazer', 'Creature — Beast', 'Mutate {1}{G}{G}') },
      { name: 'Pouncing Shoreshark', quantity: 1, card: creature('Pouncing Shoreshark', 'Creature — Shark', 'Mutate {U}') },
      { name: 'Wolf', quantity: 1, card: creature('Wolf', 'Creature — Wolf') },
      { name: 'Villager', quantity: 1, card: creature('Villager', 'Creature — Human Peasant') },
      { name: 'Forest', quantity: 3 },
    ];
    let g = newGame(deck, true, 0, () => 0.5);
    const find = (n: string) => g.cards.find((c) => c.entry.name === n)!;
    for (const n of ['Wolf', 'Villager']) g = moveTo(g, find(n).uid, 'battlefield');
    const wolf = find('Wolf');
    g = update(g, wolf.uid, { tapped: true, counters: 1 });
    expect(canMutate(find('Gemrazer'))).toBe(true);
    expect(mutateTargets(g, find('Gemrazer').uid).map((c) => c.entry.name)).toEqual(['Wolf']);

    // Over: Gemrazer is on top and the pile keeps the Wolf's state.
    g = mutate(g, find('Gemrazer').uid, wolf.uid, 'over');
    const top = inZone(g, 'battlefield').find((c) => c.merged)!;
    expect(pieces(top).map((c) => c.entry.name)).toEqual(['Gemrazer', 'Wolf']);
    expect([top.tapped, top.counters]).toEqual([true, 1]);
    // Under: the Shoreshark goes to the bottom of the pile.
    g = mutate(g, find('Pouncing Shoreshark').uid, top.uid, 'under');
    const pile = inZone(g, 'battlefield').find((c) => c.merged)!;
    expect(pieces(pile).map((c) => c.entry.name)).toEqual(['Gemrazer', 'Wolf', 'Pouncing Shoreshark']);
    expect(inZone(g, 'battlefield')).toHaveLength(2);

    expect(pieces(inZone(makeTop(g, pile.uid, 1), 'battlefield').find((c) => c.merged)!)[0].entry.name).toBe('Wolf');
    const split = splitOff(g, pile.uid, 2);
    expect(inZone(split, 'battlefield').map((c) => c.entry.name)).toEqual(['Gemrazer', 'Pouncing Shoreshark', 'Villager']);

    // Dying: every card of the pile goes to the graveyard on its own.
    const dead = moveTo(g, pile.uid, 'graveyard');
    expect(inZone(dead, 'graveyard').map((c) => c.entry.name)).toEqual(['Gemrazer', 'Wolf', 'Pouncing Shoreshark']);
    expect(inZone(dead, 'graveyard').every((c) => !c.merged && !c.tapped && !c.counters)).toBe(true);
    expect(dead.cards).toHaveLength(7);
  });

  it('untaps and draws on the next turn', () => {
    let g = game();
    const c = inZone(g, 'hand')[0];
    g = update(moveTo(g, c.uid, 'lands'), c.uid, { tapped: true });
    expect(g.landPlayed).toBe(true);
    const n = nextTurn(g);
    expect(n.turn).toBe(2);
    expect(n.landPlayed).toBe(false);
    expect(inZone(n, 'lands')[0].tapped).toBe(false);
    expect(inZone(n, 'hand')).toHaveLength(7);
  });

  it('on the draw, draws for turn 1 before moving on to turn 2', () => {
    const start = newGame(entries, false, 0, () => 0.5);
    expect([start.turn, inZone(start, 'hand').length]).toEqual([1, 7]);
    const first = nextTurn(start);
    expect([first.turn, inZone(first, 'hand').length]).toEqual([1, 8]);
    const second = nextTurn(first);
    expect([second.turn, inZone(second, 'hand').length]).toEqual([2, 9]);
  });
});
