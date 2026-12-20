import { sameCardKey, type Card } from './scryfall';
import type { ResolvedEntry } from './stats';

export type Severity = 'ok' | 'warn' | 'error';

export interface Check {
  severity: Severity;
  text: string;
  detail?: string;
}

const NUMBERS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** How many copies a deck may hold: basics and "any number" cards have no limit, "up to seven" cards their own. */
export function copyLimit(card: Card | undefined, status: string | undefined): number {
  if (status === 'restricted') return 1;
  if (!card) return 4;
  if (card.typeLine.includes('Basic') || /deck can have any number of cards named/i.test(card.oracleText)) return Infinity;
  const upTo = card.oracleText.match(/deck can have up to (\w+) cards named/i)?.[1].toLowerCase();
  return (upTo && (NUMBERS[upTo] ?? Number(upTo))) || 4;
}

/** Why a card can't be played in the format, or undefined if it can (or the format isn't checked). */
export function formatProblem(card: Card | undefined, format: string): 'banned' | 'not legal' | undefined {
  if (format === 'other' || !card) return undefined;
  const status = card.legalities[format];
  if (status === 'legal' || status === 'restricted') return undefined;
  return status === 'banned' ? 'banned' : 'not legal';
}

const sum = (es: ResolvedEntry[]) => es.reduce((n, e) => n + e.quantity, 0);
const formatName = (f: string) => f[0].toUpperCase() + f.slice(1);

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
    if (n === 0) continue;
    const problem = formatProblem(card, format);
    if (problem) checks.push({ severity: 'error', text: `${name} is ${problem} in ${formatName(format)}`, detail: 'format' });
    const max = copyLimit(card, format === 'other' ? undefined : card?.legalities[format]);
    if (n > max) checks.push({ severity: 'warn', text: `${n} copies of ${name} across main and sideboard`, detail: `max ${max}` });
  }
  return checks;
}

export const problems = (checks: Check[]) => checks.filter((c) => c.severity !== 'ok');

/**
 * What would keep a finished deck out of a tournament, banned and not-legal
 * cards first. Nothing for a deck still being built, or with no format to check.
 */
export function tournamentProblems(deck: { format: string; status?: 'building' }, main: ResolvedEntry[], side: ResolvedEntry[]): Check[] {
  if (deck.status === 'building' || deck.format === 'other') return [];
  const found = problems(checkDeck(main, side, deck.format));
  return [...found.filter((c) => c.detail === 'format'), ...found.filter((c) => c.detail !== 'format')];
}

/** When the least recently fetched card's legality was looked up; undefined when a card isn't known at all. */
export function legalityCheckedAt(entries: ResolvedEntry[]): number | undefined {
  if (!entries.length || entries.some((e) => !e.card)) return undefined;
  return Math.min(...entries.map((e) => e.card!.fetchedAt));
}
