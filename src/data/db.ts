// IndexedDB storage. Everything outside src/data talks to the repository
// functions in ./repo, never to Dexie directly, so this can later be swapped
// for an online service.
import Dexie, { type EntityTable } from 'dexie';
import type { Card, CheapestPrint } from '../lib/scryfall';
import type { DeckEntry } from '../lib/parseDeck';
import type { CardChange } from '../lib/deckDiff';
import type { SwapPair } from '../lib/draft';
import type { KeyNumbers } from '../lib/stats';
import type { Lists } from '../lib/draft';
import type { SlotKey } from '../lib/buildPlan';
import type Anthropic from '@anthropic-ai/sdk';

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
  stats?: Omit<KeyNumbers, 'flood'> & { flood?: number; curve: number[] };
}

/** One match played with a deck, by games won and lost. */
export interface MatchResult {
  id: string;
  at: number;
  opponent: string;
  won: number;
  lost: number;
  note: string;
  /** Whether you were on the play or on the draw in game one; missing when not recorded. */
  start?: 'play' | 'draw';
  /** How game one went; the rest were played after sideboarding. Missing when not recorded, though the score may say (see gameOneOf). */
  gameOne?: 'won' | 'lost' | 'drawn';
}

/** What the player wants from a deck they're building from scratch. */
export interface DeckBrief {
  /** The idea in the player's own words. */
  concept: string;
  /** Colours they've settled on (WUBRG letters); empty means not decided yet. */
  colors: string[];
  /** Most the whole deck should cost, in dollars. */
  budgetTotal?: number;
  /** Most any one card should cost, in dollars. */
  budgetPerCard?: number;
  /** Count copies the player already owns as free. */
  ownedFree: boolean;
  /** How many cards each slot should get; missing slots use the defaults. */
  targets?: Partial<Record<SlotKey, number>>;
  /** Cards the player moved to another slot than the app guessed, by name. */
  placed?: Record<string, SlotKey>;
}

export interface Deck {
  id: string;
  /** 'building' while a deck started from scratch is being filled in; missing means a finished deck. */
  status?: 'building';
  /** Set for decks started from scratch. */
  brief?: DeckBrief;
  /** For a copy: the deck it was first copied from. Versions of one deck share their cards, so they never need separate copies. */
  copyOf?: string;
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
  /** Logged match results, in no particular order. Missing until the first one. */
  matches?: MatchResult[];
  /**
   * When each field, match ("match:id") and sideboard plan ("guide:id") was last changed or removed, so
   * edits made on two devices can be merged (see lib/mergeDeck). Missing entries haven't changed since creation.
   */
  edited?: Record<string, number>;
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

/** A card you mean to buy, with the decks it's for. Synced like the collection. */
export interface WishItem {
  /** cardKey(name) */
  key: string;
  name: string;
  /** Copies wanted in all: the sum over `decks`, or set by hand. */
  quantity: number;
  /** Which decks wanted it and how many each (deck ids; the deck may since be deleted). */
  decks: { deckId: string; quantity: number }[];
  /** Prices when first added, to compare with today's. */
  addedPriceEur?: number;
  addedPriceUsd?: number;
  addedAt: number;
  updatedAt: number;
}

/** A conversation with Claude about one deck. Kept on this device only; never synced. */
export interface DeckChat {
  deckId: string;
  /** The API conversation exactly as sent and received, so it can be continued. */
  messages: Anthropic.Beta.BetaMessageParam[];
  /** The deck as Claude last saw it, to tell it what changed since. */
  seen: Lists | null;
  /** The notes (game plan, mulligan, sideboard plans) as last sent, likewise. Missing on older chats. */
  seenNotes?: string;
  /** Proposals (tool call ids) the player applied. */
  applied: string[];
  /** Running API cost in USD. */
  cost: number;
  updatedAt: number;
}

/** A deleted deck, kept on this device for a while so it can be restored. Never synced. */
export interface DeletedDeck {
  id: string;
  deck: Deck;
  /** Its chat with Claude, if it had one. */
  chat?: DeckChat;
  deletedAt: number;
}

class OrganizerDB extends Dexie {
  decks!: EntityTable<Deck, 'id'>;
  /** Scryfall card cache, keyed by lower-cased name (also by the name a deck used, for DFCs). */
  cards!: EntityTable<Card, 'key'>;
  collection!: EntityTable<OwnedCard, 'key'>;
  chats!: EntityTable<DeckChat, 'deckId'>;
  wishlist!: EntityTable<WishItem, 'key'>;
  trash!: EntityTable<DeletedDeck, 'id'>;
  /** Cheapest printing of wish list cards, cached like `cards`. */
  prints!: EntityTable<CheapestPrint, 'oracleId'>;
  /** Tokens and emblems that cards make, cached like `cards` but by Scryfall id: many tokens share a name. */
  tokens!: EntityTable<Card, 'id'>;

  constructor() {
    super('mtg-organizer');
    this.version(1).stores({
      decks: 'id, name, format, updatedAt',
      cards: 'key, oracleId',
      collection: 'key',
    });
    this.version(2).stores({ chats: 'deckId' });
    this.version(3).stores({ wishlist: 'key' });
    this.version(4).stores({ trash: 'id, deletedAt' });
    this.version(5).stores({ prints: 'oracleId' });
    this.version(6).stores({ tokens: 'id' });
  }
}

export const db = new OrganizerDB();
