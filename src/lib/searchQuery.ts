// Advanced-search form → Scryfall query string (https://scryfall.com/docs/syntax).
// Pure, so the form can show the query it runs and tests can pin it down.

export type ColorMode = 'exactly' | 'including' | 'atMost';

export interface SearchFilters {
  name: string;
  text: string;
  /** Card types (creature, instant…); a card matching any of them passes. */
  types: string[];
  /** Free subtype/type words, e.g. "goblin" or "equipment". */
  subtype: string;
  /** W U B R G, plus C for colorless. */
  colors: string[];
  colorMode: ColorMode;
  /** Limit to cards whose color identity fits these colors (the deck's). */
  fitColors: string[] | null;
  mvMin: string;
  mvMax: string;
  powMin: string;
  touMin: string;
  rarities: string[];
  /** Oracle tags (otag:…); a card matching any of them passes. */
  roles: string[];
  format: string | null;
  maxPrice: string;
  set: string;
  /** Anything else, in raw Scryfall syntax. */
  extra: string;
}

export const EMPTY_FILTERS: SearchFilters = {
  name: '',
  text: '',
  types: [],
  subtype: '',
  colors: [],
  colorMode: 'including',
  fitColors: null,
  mvMin: '',
  mvMax: '',
  powMin: '',
  touMin: '',
  rarities: [],
  roles: [],
  format: null,
  maxPrice: '',
  set: '',
  extra: '',
};

const COLOR_OP: Record<ColorMode, string> = { exactly: '=', including: '>=', atMost: '<=' };

/** Quote a value when it has spaces or quotes; Scryfall treats bare words as separate terms. */
const quote = (v: string) => (/[\s"()]/.test(v) ? `"${v.replace(/"/g, '')}"` : v);
const num = (v: string) => (v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const anyOf = (terms: string[]) => (terms.length === 1 ? terms[0] : `(${terms.join(' or ')})`);

export function buildQuery(f: SearchFilters): string {
  const q: string[] = [];
  const name = f.name.trim();
  if (name) q.push(...name.split(/\s+/).map((w) => (/[:<>=]/.test(w) ? quote(w) : w)));
  const text = f.text.trim();
  if (text) q.push(`o:${quote(text)}`);
  if (f.types.length) q.push(anyOf(f.types.map((t) => `t:${t}`)));
  for (const w of f.subtype.trim().split(/\s+/).filter(Boolean)) q.push(`t:${quote(w)}`);

  const colored = f.colors.filter((c) => c !== 'C');
  if (f.colors.includes('C') && !colored.length) q.push(f.colorMode === 'including' ? 'c:c' : 'c=c');
  else if (colored.length) q.push(`c${COLOR_OP[f.colorMode]}${colored.join('').toLowerCase()}`);
  if (f.fitColors) q.push(`id<=${f.fitColors.join('').toLowerCase() || 'c'}`);

  const lo = num(f.mvMin);
  const hi = num(f.mvMax);
  if (lo !== null && hi !== null && lo === hi) q.push(`mv=${lo}`);
  else {
    if (lo !== null) q.push(`mv>=${lo}`);
    if (hi !== null) q.push(`mv<=${hi}`);
  }
  const pow = num(f.powMin);
  if (pow !== null) q.push(`pow>=${pow}`);
  const tou = num(f.touMin);
  if (tou !== null) q.push(`tou>=${tou}`);
  if (f.rarities.length) q.push(anyOf(f.rarities.map((r) => `r:${r}`)));
  if (f.roles.length) q.push(anyOf(f.roles.map((r) => `otag:${r}`)));
  if (f.format && f.format !== 'other') {
    q.push(`f:${f.format}`);
    // Command Tower, Arcane Signet and friends are legal but do nothing in a 60-card deck.
    q.push('-o:commander');
  }
  const price = num(f.maxPrice);
  if (price !== null) q.push(`usd<=${price}`);
  const set = f.set.trim();
  if (set) q.push(`e:${quote(set.toLowerCase())}`);
  const extra = f.extra.trim();
  if (extra) q.push(extra);
  return q.join(' ');
}

/** How many filters are set, for a "Filters (3)" badge. Format and deck colors are defaults, so they don't count. */
export function activeCount(f: SearchFilters): number {
  return [
    f.name.trim(),
    f.text.trim(),
    f.types.length,
    f.subtype.trim(),
    f.colors.length,
    f.mvMin.trim() || f.mvMax.trim(),
    f.powMin.trim(),
    f.touMin.trim(),
    f.rarities.length,
    f.roles.length,
    f.maxPrice.trim(),
    f.set.trim(),
    f.extra.trim(),
  ].filter(Boolean).length;
}
