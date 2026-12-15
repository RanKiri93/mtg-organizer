import { sameCardKey, type Card } from './scryfall';
import type { ResolvedEntry } from './stats';

export type Severity = 'ok' | 'warn' | 'error';

export interface Check {
  severity: Severity;
  text: string;
  detail?: string;
}

// Cards whose text lifts the four-copy limit.
const ANY_NUMBER = /deck can have any number of cards named|deck can have up to \w+ cards named/i;
const unlimited = (c?: Card) => !!c && (c.typeLine.includes('Basic') || ANY_NUMBER.test(c.oracleText));

const sum = (es: ResolvedEntry[]) => es.reduce((n, e) => n + e.quantity, 0);

/** Constructed deck checks. `format` is a Scryfall legality key; 'other' skips the format checks. */
export function checkDeck(main: ResolvedEntry[], side: ResolvedEntry[], format: string): Check[] {
  const checks: Check[] = [];
  const mainCount = sum(main);
  const sideCount = sum(side);

  checks.push(mainCount >= 60 ? { severity: 'ok', text: 'Main deck', detail: `${mainCount} / 60+` } : { severity: 'error', text: `Main deck has ${mainCount} cards`, detail: 'needs 60+' });
  if (sideCount > 15) checks.push({ severity: 'error', text: `Sideboard has ${sideCount} cards`, detail: 'max 15' });

  const copies = new Map<string, { name: string; n: number; card?: Card }>();
  for (const e of [...main, ...side]) {
    const key = sameCardKey(e.name);
    const c = copies.get(key) ?? { name: e.name, n: 0, card: e.card };
    c.n += e.quantity;
    copies.set(key, c);
  }

  for (const { name, n, card } of copies.values()) {
    if (n === 0 || unlimited(card)) continue;
    const status = card?.legalities[format];
    if (format !== 'other' && card && status !== 'legal' && status !== 'restricted') {
      checks.push({ severity: 'error', text: `${name} is ${status === 'banned' ? 'banned' : 'not legal'} in ${format[0].toUpperCase() + format.slice(1)}`, detail: 'format' });
    }
    const max = status === 'restricted' ? 1 : 4;
    if (n > max) checks.push({ severity: 'warn', text: `${n} copies of ${name} across main and sideboard`, detail: `max ${max}` });
  }
  return checks;
}

export const problems = (checks: Check[]) => checks.filter((c) => c.severity !== 'ok');
