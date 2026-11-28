import { describe, expect, it } from 'vitest';
import { findNeeds, fit, spellColors } from '../deckNeeds';
import { landModel } from '../lands';
import { suggest } from '../manaSuggest';
import type { Card } from '../scryfall';

const card = (name: string, over: Partial<Card>): Card => ({
  key: name.toLowerCase(), id: name, oracleId: '', name, manaCost: '', cmc: 0, typeLine: 'Land', oracleText: '',
  colors: [], colorIdentity: [], legalities: {}, fetchedAt: 0, ...over,
});
const forest = card('Forest', { typeLine: 'Basic Land — Forest', oracleText: '({T}: Add {G}.)' });
const mountain = card('Mountain', { typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)' });
const foothills = card('Wooded Foothills', { oracleText: '{T}, Pay 1 life, Sacrifice this land: Search your library for a Mountain or Forest card, put it onto the battlefield, then shuffle.', priceUsd: 20 });
// Finds only a basic Forest: exactly as good as a Forest for colors.
const path = card('Sylvan Path', { oracleText: '{T}, Sacrifice this land: Search your library for a basic Forest card, put it onto the battlefield, then shuffle.', priceUsd: 1 });
const ridgeline = card('Restless Ridgeline', { oracleText: 'This land enters tapped.\n{T}: Add {R} or {G}.\n{2}{R}{G}: This land becomes a 3/4 red and green Dinosaur creature until end of turn. It\'s still a land.' });
const karplusan = card('Karplusan Forest', { oracleText: '{T}: Add {C}.\n{T}: Add {R} or {G}. This land deals 1 damage to you.' });
const toph = card('Toph, the Blind Bandit', { typeLine: 'Legendary Creature', manaCost: '{2}{G}', cmc: 3, oracleText: 'When Toph enters, earthbend 2.' });
const harrow = card('Harrow', { typeLine: 'Instant', manaCost: '{2}{G}', cmc: 3, oracleText: 'As an additional cost to cast this spell, sacrifice a land.\nSearch your library for up to two basic land cards, put them onto the battlefield, then shuffle.' });
const elves = card('Llanowar Elves', { typeLine: 'Creature — Elf Druid', manaCost: '{G}', cmc: 1, oracleText: '{T}: Add {G}.' });
const bolt = card('Lightning Bolt', { typeLine: 'Instant', manaCost: '{R}', cmc: 1 });
const filler = card('Filler', { typeLine: 'Sorcery', manaCost: '{3}', cmc: 3 });

// Too few green sources for an earthbend deck.
const deck = [
  { name: 'Forest', quantity: 8, card: forest },
  { name: 'Mountain', quantity: 12, card: mountain },
  { name: 'Toph, the Blind Bandit', quantity: 4, card: toph },
  { name: 'Harrow', quantity: 4, card: harrow },
  { name: 'Llanowar Elves', quantity: 4, card: elves },
  { name: 'Lightning Bolt', quantity: 4, card: bolt },
  { name: 'Filler', quantity: 24, card: filler },
];
const base = { maxPrice: null, budget: null, maxSwaps: 3, owned: {}, ownedOnly: false };

describe('land roles', () => {
  it('reads roles from Oracle text', () => {
    expect(landModel(foothills).roles).toMatchObject({ sacrificesSelf: true, creatureLand: false, basic: false });
    expect(landModel(ridgeline).roles.creatureLand).toBe(true);
    expect(landModel(karplusan).roles.pain).toBe(true);
    expect(landModel(forest).roles).toMatchObject({ basic: true, sacrificesSelf: false });
    // Restricted mana doesn't fix colors; a {2} search isn't a fetch; a {1} search acts like a tapped fetch.
    const maelstrom = landModel(card('Maelstrom of the Spirit Dragon', { oracleText: '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Dragon spell or an Omen spell.\n{4}, {T}, Sacrifice this land: Search your library for a Dragon card, reveal it, put it into your hand, then shuffle.' }));
    expect(maelstrom.colors.size).toBe(0);
    expect(maelstrom.fetch).toBeUndefined();
    expect([...landModel(card('Scene of the Crime', { oracleText: 'This land enters tapped.\n{T}: Add {C}.\n{T}, Tap an untapped creature you control: Add one mana of any color.\n{2}, Sacrifice this land: Draw a card.' })).colors]).toEqual([]);
    expect(landModel(card('Demolition Field', { oracleText: "{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That land's controller may search their library for a basic land card, put it onto the battlefield, then shuffle. You may search your library for a basic land card, put it onto the battlefield, then shuffle." })).fetch).toBeUndefined();
    expect(landModel(card('Naya Panorama', { oracleText: '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Search your library for a basic Mountain, Forest, or Plains card, put it onto the battlefield tapped, then shuffle.' })).fetch).toMatchObject({ tapped: true, basicOnly: true });
    expect(landModel(card('Evolving Wilds', { oracleText: '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.' })).fetch).toMatchObject({ tapped: true });
    expect(landModel(foothills).fetch).toMatchObject({ tapped: false, types: ['Mountain', 'Forest'] });
    // Older Oracle text names the card.
    expect(landModel(card('Old Fetch', { oracleText: '{T}, Sacrifice Old Fetch: Search your library for a basic land card.' })).roles.sacrificesSelf).toBe(true);
  });
});

describe('deck needs', () => {
  it('finds earthbend, land creatures and basic search, but not stray cards', () => {
    const needs = findNeeds(deck);
    expect(needs.map((n) => n.id).sort()).toEqual(['basicSearch', 'landCreatures', 'landsDie']);
    expect(needs.find((n) => n.id === 'landsDie')!.weight).toBe(8); // Toph ×4 + Harrow ×4
    expect(needs.find((n) => n.id === 'landsDie')!.label).toMatch(/earthbend/i);
    expect(findNeeds([...deck, { name: 'Shoopuf', quantity: 1, card: card('Shoopuf', { typeLine: 'Enchantment', manaCost: '{1}{G}', oracleText: 'Landfall — Whenever a land you control enters, …' }) }]).some((n) => n.id === 'landfall')).toBe(false);
  });

  it('values self-sacrificing lands and penalizes thin basics', () => {
    const needs = { list: findNeeds(deck), colors: spellColors(deck) };
    const withFetch = deck.map((e) => (e.name === 'Mountain' ? { ...e, quantity: 11 } : e)).concat({ name: 'Wooded Foothills', quantity: 1, card: foothills });
    expect(fit(withFetch, needs)).toBeGreaterThan(fit(deck, needs));
    const fewBasics = [{ name: 'Forest', quantity: 1, card: forest }, { name: 'Mountain', quantity: 1, card: mountain }, ...deck.slice(2)];
    expect(fit(fewBasics, needs)).toBeLessThan(fit(deck, needs));
  });
});

describe('mana suggestions with needs', () => {
  it('prefers a fetch land over an equal color fix when lands come back', () => {
    const needs = { list: findNeeds(deck), colors: spellColors(deck) };
    const plain = suggest({ entries: deck, candidates: [path], basics: [forest, mountain], options: base });
    const tuned = suggest({ entries: deck, candidates: [path], basics: [forest, mountain], options: base, needs });
    // Colors alone, Forest vs. the fetch is a coin flip decided by simulation noise. With earthbend, the fetch wins every time.
    const paths = (pkgs: typeof plain) => pkgs.find((p) => p.id === 'best')!.swaps.filter((s) => s.in === 'Sylvan Path').length;
    const best = tuned.find((p) => p.id === 'best')!;
    expect(paths(tuned)).toBe(best.swaps.length);
    expect(paths(tuned)).toBeGreaterThan(paths(plain));
    expect(best.swaps.find((s) => s.in === 'Sylvan Path')!.reasons).toContain('sacrifices itself, and earthbend brings it back');
    // Plenty of Mountains left for Harrow, so no warning about basics.
    expect(best.swaps.flatMap((s) => s.reasons).some((r) => r.startsWith('leaves fewer basics'))).toBe(false);
    // A tiebreaker only: castability stays within a couple of points of the colors-only fix.
    expect(best.scoreAfter).toBeGreaterThan(plain.find((p) => p.id === 'best')!.scoreAfter - 0.025);
  });

  it('explains color gains and never swaps out a locked land', () => {
    const packages = suggest({ entries: deck, candidates: [], basics: [forest, mountain], options: { ...base, locked: ['Mountain'] } });
    expect(packages.flatMap((p) => p.swaps).some((s) => s.out === 'Mountain')).toBe(false);
    const open = suggest({ entries: deck, candidates: [], basics: [forest, mountain], options: base });
    expect(open.find((p) => p.id === 'best')!.swaps[0].reasons).toContain('+green');
  });
});
