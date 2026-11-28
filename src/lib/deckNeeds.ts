// What a deck wants from its lands beyond colors, read from its spells' Oracle
// text. The mana base fixer uses these as a tiebreaker between equally good
// color fixes, and to widen the pool of lands it looks at.
import { isLand, type Color, type ResolvedEntry } from './stats';
import { BASIC_TYPES, landModel, landTypes, type LandModel } from './lands';

export type NeedId = 'landsDie' | 'landfall' | 'landCreatures' | 'basicSearch';

export interface Need {
  id: NeedId;
  /** Copies of the cards that create this need. */
  weight: number;
  /** Card names behind it, for the UI. */
  because: string[];
  /** One line for the UI: what the need is and what it values. */
  label: string;
  /** Lands to add to the candidate pool for this need (a Scryfall query fragment). */
  query?: string;
}

const RULES: { id: NeedId; re: RegExp; label: (earthbend: boolean) => string; query?: string }[] = [
  {
    id: 'landsDie',
    re: /earthbend|sacrifice an? (other )?lands?\b/i,
    label: (e) => (e ? 'Earthbend brings lands back, so lands that sacrifice themselves get reused' : 'Sacrifices lands, so lands that sacrifice themselves add value'),
    query: 'o:"sacrifice this land" (o:search or o:"draw a card")',
  },
  { id: 'landfall', re: /landfall|whenever an? (other )?lands? (you control )?enters/i, label: () => 'Landfall, so fetch lands trigger it twice', query: 'o:"sacrifice this land" o:search' },
  { id: 'landCreatures', re: /earthbend|land creatures?/i, label: () => 'Lands become creatures, so creature lands are worth more', query: 'o:"this land becomes" o:creature' },
  { id: 'basicSearch', re: /search your library for [^.]*basic lands?/i, label: () => 'Searches for basic lands, so keep enough basics of each color' },
];

/** Below this many copies a need is a stray card, not a theme. */
const MIN_WEIGHT = 2;

export function findNeeds(entries: ResolvedEntry[]): Need[] {
  const spells = entries.filter((e) => e.card && !isLand(e.card));
  const earthbend = spells.some((e) => /earthbend/i.test(e.card!.oracleText));
  const out: Need[] = [];
  for (const r of RULES) {
    const hits = spells.filter((e) => r.re.test(e.card!.oracleText));
    const weight = hits.reduce((n, e) => n + e.quantity, 0);
    if (weight >= MIN_WEIGHT) out.push({ id: r.id, weight, because: hits.map((e) => e.name), label: r.label(earthbend), query: r.query });
  }
  return out;
}

// ---- Scoring -------------------------------------------------------------

/** 0..1: how strongly a need counts; about 8 copies is a full theme. */
const strength = (needs: Need[], id: NeedId) => Math.min(1, (needs.find((n) => n.id === id)?.weight ?? 0) / 8);
/** Diminishing returns: the first copy of a role matters most. */
const saturate = (k: number) => 1 - 0.75 ** k;
/** Harrow fetches two at a time, so fewer than this many basics of a needed type is thin. */
const BASICS_PER_TYPE = 2;
const BASICS_TOTAL = 8;

/** Colors the deck's spells ask for. */
export function spellColors(entries: ResolvedEntry[]): Set<Color> {
  const out = new Set<Color>();
  for (const e of entries) if (e.card && !isLand(e.card)) for (const c of 'WUBRG') if (e.card.manaCost.includes(c)) out.add(c as Color);
  return out;
}

/**
 * How well the lands fit the deck's needs, about -1..1. Not a castability
 * number: the fixer scales it down so it only breaks near-ties.
 */
export function fit(entries: ResolvedEntry[], needs: Needs): number {
  if (!needs.list.length) return 0;
  const lands = entries.filter((e) => e.card && isLand(e.card)).map((e) => ({ q: e.quantity, m: landModel(e.card!) }));
  const count = (pred: (m: LandModel) => boolean) => lands.reduce((n, l) => n + (pred(l.m) ? l.q : 0), 0);
  let v = 0;
  const sac = strength(needs.list, 'landsDie') + 0.5 * strength(needs.list, 'landfall');
  if (sac) v += Math.min(1, sac) * saturate(count((m) => m.roles.sacrificesSelf));
  const creature = strength(needs.list, 'landCreatures');
  if (creature) v += creature * saturate(count((m) => m.roles.creatureLand));
  const search = strength(needs.list, 'basicSearch');
  if (search) {
    const basics = lands.filter((l) => l.m.roles.basic);
    const total = basics.reduce((n, l) => n + l.q, 0);
    const thin = Math.max(0, BASICS_TOTAL - total) / BASICS_TOTAL;
    const types = [...needs.colors].map((c) => Object.keys(BASIC_TYPES).find((t) => BASIC_TYPES[t] === c)!);
    const short = types.length ? types.reduce((n, t) => n + Math.max(0, BASICS_PER_TYPE - basics.filter((l) => l.m.card.typeLine.includes(t)).reduce((k, l) => k + l.q, 0)) / BASICS_PER_TYPE, 0) / types.length : 0;
    v -= search * (0.5 * thin + 0.5 * short);
  }
  return v;
}

/** Needs plus the deck's spell colors, which the basics check uses. */
export interface Needs {
  list: Need[];
  colors: Set<Color>;
}

/** How much a single land would add to the fit, for ranking candidates before simulating. */
export function roleBonus(m: LandModel, needs: Needs): number {
  let v = 0;
  if (m.roles.sacrificesSelf) v += Math.min(1, strength(needs.list, 'landsDie') + 0.5 * strength(needs.list, 'landfall'));
  if (m.roles.creatureLand) v += strength(needs.list, 'landCreatures');
  if (m.roles.basic) v += 0.5 * strength(needs.list, 'basicSearch');
  return v;
}

/** Short, plain reasons a swap fits (or works against) the deck's needs. `after` is the deck with the swap made. */
export function roleReasons(inM: LandModel, outM: LandModel, needs: Needs, after: ResolvedEntry[]): string[] {
  const has = (id: NeedId) => needs.list.some((n) => n.id === id);
  const earthbend = needs.list.some((n) => n.id === 'landsDie' && /earthbend/i.test(n.label));
  const r: string[] = [];
  if (inM.roles.sacrificesSelf && !outM.roles.sacrificesSelf) {
    if (has('landsDie')) r.push(earthbend ? 'sacrifices itself, and earthbend brings it back' : 'sacrifices itself for value');
    else if (has('landfall') && inM.fetch) r.push('two landfall triggers');
  }
  if (inM.roles.creatureLand && !outM.roles.creatureLand && has('landCreatures')) r.push('a creature land');
  if (outM.roles.creatureLand && !inM.roles.creatureLand && has('landCreatures')) r.push('loses a creature land');
  if (outM.roles.basic && !inM.roles.basic && has('basicSearch')) {
    // Only worth saying once basics actually run thin.
    const basics = after.filter((e) => e.card?.typeLine.includes('Basic'));
    const total = basics.reduce((n, e) => n + e.quantity, 0);
    const type = landTypes(outM.card)[0];
    const ofType = basics.filter((e) => e.card!.typeLine.includes(type)).reduce((n, e) => n + e.quantity, 0);
    if (total < BASICS_TOTAL || (needs.colors.has(BASIC_TYPES[type]) && ofType < BASICS_PER_TYPE)) r.push(`leaves fewer basics for ${needs.list.find((n) => n.id === 'basicSearch')!.because[0]}`);
  }
  return r;
}
