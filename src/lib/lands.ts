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

export interface LandModel {
  card: Card;
  /** Colors it taps for by itself. */
  colors: Set<Color>;
  /** Filter lands: two colors it can make when another land pays the hybrid cost. */
  filter?: [Color, Color];
  fetch?: Fetch;
  tapped: TappedRule;
}

const FILTER = /\{([WUBRG])\/([WUBRG])\},\s*\{T\}: Add/;

export function landModel(card: Card): LandModel {
  const text = card.oracleText;
  const colors = new Set<Color>();
  for (const t of landTypes(card)) colors.add(BASIC_TYPES[t]);
  if (/mana of any color/i.test(text)) COLORS.forEach((c) => colors.add(c));
  // Read "Add …" abilities, except a filter land's paid one (that's modelled separately).
  for (const line of text.split('\n')) {
    if (FILTER.test(line)) continue;
    for (const m of line.matchAll(/add ([^.]*)/gi)) for (const s of m[1].matchAll(/\{([WUBRG])\}/g)) colors.add(s[1] as Color);
  }

  const f = FILTER.exec(text);
  const filter = f ? ([f[1], f[2]] as [Color, Color]) : undefined;

  let fetch: Fetch | undefined;
  const fm = /search your library for an? ([^.]*?) card[^.]*?put it onto the battlefield( tapped)?/i.exec(text);
  if (fm) fetch = { types: Object.keys(BASIC_TYPES).filter((t) => fm[1].includes(t)), basicOnly: /basic/i.test(fm[1]), tapped: !!fm[2] };

  let tapped: TappedRule = { kind: 'never' };
  const check = /enters tapped unless you control an? ([^.]+)\./i.exec(text);
  if (/you may pay 2 life\. if you don't, it enters tapped/i.test(text)) tapped = { kind: 'shock' };
  else if (/enters tapped unless you control two or fewer other lands/i.test(text)) tapped = { kind: 'fast' };
  else if (check) tapped = { kind: 'check', types: Object.keys(BASIC_TYPES).filter((t) => check[1].includes(t)) };
  else if (/enters (the battlefield )?tapped/i.test(text)) tapped = { kind: 'always' };

  return { card, colors, filter, fetch, tapped };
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
