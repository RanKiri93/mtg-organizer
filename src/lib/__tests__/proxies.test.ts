import { describe, expect, it } from 'vitest';
import type { Card } from '../scryfall';
import { OwnedMap } from '../owned';
import { pages, printImage, proxyList, type ProxyOptions } from '../proxies';

const card = (name: string, over: Partial<Card> = {}): Card => ({ name, typeLine: 'Instant', image: `img/${name}`, ...over }) as Card;
const entry = (quantity: number, name: string, c: Card | undefined = card(name)) => ({ quantity, name, card: c });
const all: ProxyOptions = { missingOnly: false, sideboard: true, basics: true, backs: true };
const names = (l: ReturnType<typeof proxyList>) => l.cards.map((c) => (c.back ? `${c.name} (back)` : c.name));

describe('proxy list', () => {
  it('prints every copy of the main deck and sideboard', () => {
    const l = proxyList([entry(2, 'Bolt'), entry(1, 'Heat')], [entry(1, 'Hearse')], new OwnedMap([]), all);
    expect(names(l)).toEqual(['Bolt', 'Bolt', 'Heat', 'Hearse']);
    expect(proxyList([entry(2, 'Bolt')], [entry(1, 'Hearse')], new OwnedMap([]), { ...all, sideboard: false }).cards).toHaveLength(2);
  });

  it('prints only the copies you do not own, counting both boards together', () => {
    const owned = new OwnedMap([
      { name: 'Bolt', quantity: 3 },
      { name: 'Heat', quantity: 5 },
    ]);
    const l = proxyList([entry(3, 'Bolt'), entry(2, 'Heat')], [entry(1, 'Bolt'), entry(2, 'Hearse')], owned, { ...all, missingOnly: true });
    expect(names(l)).toEqual(['Bolt', 'Hearse', 'Hearse']);
  });

  it('treats both spellings of a double-faced card as one card, and adds its back', () => {
    const dfc = card('Sink into Stupor // Soporific Springs', { image: 'front', backImage: 'back' });
    const owned = new OwnedMap([{ name: 'Sink into Stupor // Soporific Springs', quantity: 1 }]);
    const l = proxyList([entry(2, 'Sink into Stupor', dfc)], [entry(1, 'Sink into Stupor // Soporific Springs', dfc)], owned, { ...all, missingOnly: true });
    expect(l.cards).toEqual([
      { name: dfc.name, image: 'front' },
      { name: dfc.name, image: 'back', back: true },
      { name: dfc.name, image: 'front' },
      { name: dfc.name, image: 'back', back: true },
    ]);
    expect(proxyList([entry(1, 'Sink into Stupor', dfc)], [], owned, { ...all, backs: false }).cards).toEqual([{ name: dfc.name, image: 'front' }]);
  });

  it('leaves out basic lands unless asked', () => {
    const main = [entry(10, 'Mountain', card('Mountain', { typeLine: 'Basic Land — Mountain' })), entry(1, 'Bolt')];
    expect(names(proxyList(main, [], new OwnedMap([]), { ...all, basics: false }))).toEqual(['Bolt']);
    expect(proxyList(main, [], new OwnedMap([]), all).cards).toHaveLength(11);
  });

  it('reports cards it has no picture for instead of printing blanks', () => {
    const l = proxyList([entry(2, 'Bolt'), { quantity: 1, name: 'Typo Card' }], [], new OwnedMap([]), all);
    expect(names(l)).toEqual(['Bolt', 'Bolt']);
    expect(l.noImage).toEqual(['Typo Card']);
  });
});

describe('proxy pages', () => {
  it('cuts the cards into sheets of nine', () => {
    expect(pages([...Array(20).keys()]).map((p) => p.length)).toEqual([9, 9, 2]);
    expect(pages([])).toEqual([]);
  });

  it('asks Scryfall for the larger scan', () => {
    expect(printImage('https://cards.scryfall.io/normal/front/a/b/ab.jpg?123')).toBe('https://cards.scryfall.io/large/front/a/b/ab.jpg?123');
  });
});
