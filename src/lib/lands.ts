// How a land behaves for mana purposes, read from its Oracle text.
import type { Card } from './scryfall';
import { COLORS, type Color } from './stats';

export const BASIC_TYPES: Record<string, Color> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

export const landTypes = (c: Card) => Object.keys(BASIC_TYPES).filter((t) => c.typeLine.includes(t));

export type TappedRule =
  | { kind: 'never' }
  | { kind: 'always' }
  /** Shocklands: pay 2 life and it enters untapped. */
  | { kind: 'shock' }
  /** Fastlands: untapped while you control two or fewer other lands. */
  | { kind: 'fast' }
  /** Checklands: untapped if you control a land of one of these types. */
  | { kind: 'check'; types: string[] };

export interface Fetch {
  types: string[];
  basicOnly: boolean;
  /** The fetched land enters tapped regardless of its own rules (e.g. Landscapes). */
  tapped: boolean;
}

/** What a land does besides make mana, for decks that care (see deckNeeds). */
export interface LandRoles {
  /** Fetches, Horizon lands, Evolving Wilds: earthbend returns them when sacrificed. */
  sacrificesSelf: boolean;
  /** Can turn itself into a creature (Restless lands, Mutavault). */
  creatureLand: boolean;
  /** Deals damage to you when tapped for colored mana. */
  pain: boolean;
  /** A basic land: something Harrow and basic-only fetches can find. */
  basic: boolean;
}

export interface LandModel {
  card: Card;
  /** Colors it taps for by itself. */
  colors: Set<Color>;
  /** Filter lands: two colors it can make when another land pays the hybrid cost. */
  filter?: [Color, Color];
  fetch?: Fetch;
  tapped: TappedRule;
  roles: LandRoles;
}

const FILTER = /\{([WUBRG])\/([WUBRG])\},\s*\{T\}: Add/;

export function landModel(card: Card): LandModel {
  const text = card.oracleText;
  const colors = new Set<Color>();
  for (const t of landTypes(card)) colors.add(BASIC_TYPES[t]);
  // Read "Add …" abilities, except a filter land's paid one (that's modelled separately).
  for (const line of text.split('\n')) {
    // Filter lands are modelled separately. Restricted mana ("spend this mana only to cast a Dragon spell") can't pay for most
    // spells, and mana that needs a creature tapped (Scene of the Crime) isn't there on the turns that matter.
    if (FILTER.test(line) || /spend this mana only|tap an untapped creature/i.test(line)) continue;
    if (/mana of any color/i.test(line)) COLORS.forEach((c) => colors.add(c));
    for (const m of line.matchAll(/add ([^.]*)/gi)) for (const s of m[1].matchAll(/\{([WUBRG])\}/g)) colors.add(s[1] as Color);
  }

  const f = FILTER.exec(text);
  const filter = f ? ([f[1], f[2]] as [Color, Color]) : undefined;

  let fetch: Fetch | undefined;
  for (const line of text.split('\n')) {
    const fm = /search your library for an? ([^.]*?) card[^.]*?put it onto the battlefield( tapped)?/i.exec(line);
    if (!fm) continue;
    // Mana in the cost: {1} (Panoramas) uses up a land's mana that turn, like a tapped land; {2}+ (Demolition Field) isn't a mana fetch at all.
    const cost = line.slice(0, line.indexOf(':') + 1);
    const generic = Math.max(0, ...[...cost.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])));
    if (generic >= 2) continue;
    fetch = { types: Object.keys(BASIC_TYPES).filter((t) => fm[1].includes(t)), basicOnly: /basic/i.test(fm[1]), tapped: !!fm[2] || generic === 1 };
    break;
  }

  let tapped: TappedRule = { kind: 'never' };
  const check = /enters tapped unless you control an? ([^.]+)\./i.exec(text);
  if (/you may pay 2 life\. if you don't, it enters tapped/i.test(text)) tapped = { kind: 'shock' };
  else if (/enters tapped unless you control two or fewer other lands/i.test(text)) tapped = { kind: 'fast' };
  else if (check) tapped = { kind: 'check', types: Object.keys(BASIC_TYPES).filter((t) => check[1].includes(t)) };
  else if (/enters (the battlefield )?tapped/i.test(text)) tapped = { kind: 'always' };

  // Older Oracle text names the card instead of saying "this land".
  const self = `(?:this land|${card.name.split(' // ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`;
  const roles: LandRoles = {
    sacrificesSelf: new RegExp(`sacrifice ${self}`, 'i').test(text),
    creatureLand: new RegExp(`${self} becomes an? [^.]*creature`, 'i').test(text),
    pain: /deals 1 damage to you/i.test(text),
    basic: card.typeLine.includes('Basic'),
  };

  return { card, colors, filter, fetch, tapped, roles };
}

/** Can `fetch` find `target`? */
export function canFetch(fetch: Fetch, target: Card): boolean {
  const types = landTypes(target);
  if (fetch.basicOnly && !target.typeLine.includes('Basic')) return false;
  return fetch.types.length ? types.some((t) => fetch.types.includes(t)) : fetch.basicOnly;
}

/** Whether `land` would enter untapped next to `inPlay` (the lands already on the battlefield). */
export function entersUntapped(land: LandModel, inPlay: Card[]): boolean {
  switch (land.tapped.kind) {
    case 'never':
    case 'shock':
      return true;
    case 'always':
      return false;
    case 'fast':
      return inPlay.length <= 2;
    case 'check': {
      const types = land.tapped.types;
      return inPlay.some((c) => landTypes(c).some((t) => types.includes(t)));
    }
  }
}

/** Every color a land can provide in this deck, directly, through filtering, or by fetching. */
export function reachableColors(land: LandModel, deckLands: LandModel[]): Set<Color> {
  const out = new Set(land.colors);
  land.filter?.forEach((c) => out.add(c));
  if (land.fetch) for (const t of deckLands) if (canFetch(land.fetch, t.card)) t.colors.forEach((c) => out.add(c));
  return out;
}
