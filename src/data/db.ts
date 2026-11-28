// IndexedDB storage. Everything outside src/data talks to the repository
// functions in ./repo, never to Dexie directly, so this can later be swapped
// for an online service.
import Dexie, { type EntityTable } from 'dexie';
import type { Card } from '../lib/scryfall';
import type { DeckEntry } from '../lib/parseDeck';
import type { CardChange } from '../lib/deckDiff';
import type { SwapPair } from '../lib/draft';
import type { KeyNumbers } from '../lib/stats';

export const FORMATS = ['standard', 'pioneer', 'modern', 'premodern', 'legacy', 'vintage', 'pauper', 'other'] as const;
export type Format = (typeof FORMATS)[number];

export interface SideboardGuide {
  id: string;
  opponent: string;
  in: DeckEntry[];
  out: DeckEntry[];
  notes: string;
}

/** One saved edit to a deck's card list. */
export interface DeckRevision {
  id: string;
  at: number;
  note: string;
  changes: CardChange[];
  /** One-for-one swaps made while editing, so history can show "out → in". */
  swaps?: SwapPair[];
  /** Headline numbers and mana curve (counts at MV 0…7+) of the main deck after this change. */
  stats?: KeyNumbers & { curve: number[] };
}

export interface Deck {
  id: string;
  name: string;
  format: Format;
  archetype: string;
  description: string;
  main: DeckEntry[];
  side: DeckEntry[];
  /** Card whose art is used as the deck's cover. */
  coverCard?: string;
  gamePlan: string;
  mulligan: string;
  sideboardGuides: SideboardGuide[];
  /** Newest last. Optional because decks saved before history existed don't have it. */
  history?: DeckRevision[];
  createdAt: number;
  updatedAt: number;
}

export interface OwnedCard {
  /** cardKey(name) */
  key: string;
  name: string;
  quantity: number;
  /** Last change, for cloud sync. Missing on rows saved before sync existed. */
  updatedAt?: number;
}

class OrganizerDB extends Dexie {
  decks!: EntityTable<Deck, 'id'>;
  /** Scryfall card cache, keyed by lower-cased name (also by the name a deck used, for DFCs). */
  cards!: EntityTable<Card, 'key'>;
  collection!: EntityTable<OwnedCard, 'key'>;

  constructor() {
    super('mtg-organizer');
    this.version(1).stores({
      decks: 'id, name, format, updatedAt',
      cards: 'key, oracleId',
      collection: 'key',
    });
  }
}

export const db = new OrganizerDB();
