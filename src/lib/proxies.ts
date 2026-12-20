// Which card pictures go on a printed proxy sheet: every copy in the deck, or
// only the copies you don't own yet, so a deck can be played on paper before
// the last cards arrive.
import type { ResolvedEntry } from './stats';
import { sameCardKey } from './scryfall';
import { isBasicLand } from './wishlist';

export interface ProxyOptions {
  /** Only copies beyond what the collection holds. */
  missingOnly: boolean;
  sideboard: boolean;
  basics: boolean;
  /** Print the back of a double-faced card beside its front, to slip into the same sleeve. */
  backs: boolean;
}

export interface ProxyCard {
  name: string;
  image: string;
  back?: boolean;
}

export interface ProxyList {
  cards: ProxyCard[];
  /** Copies left off for want of a picture. */
  noImage: string[];
}

export const PER_PAGE = 9;

/** Scryfall's larger scan of the same picture, sharper on paper. */
export const printImage = (url: string) => url.replace('/normal/', '/large/');

export function proxyList(main: ResolvedEntry[], side: ResolvedEntry[], owned: Map<string, number>, o: ProxyOptions): ProxyList {
  // One line per card, however it is spelled, with the copies across both boards.
  const lines = new Map<string, { entry: ResolvedEntry; quantity: number }>();
  for (const e of [...main, ...(o.sideboard ? side : [])]) {
    if (e.quantity <= 0) continue;
    const key = sameCardKey(e.name);
    const line = lines.get(key);
    if (line) {
      line.quantity += e.quantity;
      if (!line.entry.card && e.card) line.entry = e;
    } else lines.set(key, { entry: e, quantity: e.quantity });
  }

  const cards: ProxyCard[] = [];
  const noImage: string[] = [];
  for (const { entry, quantity } of lines.values()) {
    const { name, card } = entry;
    if (!o.basics && isBasicLand(name, card)) continue;
    const copies = o.missingOnly ? quantity - (owned.get(name) ?? 0) : quantity;
    if (copies <= 0) continue;
    if (!card?.image) {
      noImage.push(name);
      continue;
    }
    for (let i = 0; i < copies; i++) {
      cards.push({ name: card.name, image: card.image });
      if (o.backs && card.backImage) cards.push({ name: card.name, image: card.backImage, back: true });
    }
  }
  return { cards, noImage };
}

/** The cards cut into sheets of nine. */
export function pages<T>(cards: T[], perPage = PER_PAGE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < cards.length; i += perPage) out.push(cards.slice(i, i + perPage));
  return out;
}
