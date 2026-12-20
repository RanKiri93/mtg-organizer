// The tokens and emblems a deck's cards make, for the playtest board.
import type { Card } from './scryfall';
import type { ResolvedEntry } from './stats';

export interface DeckToken {
  card: Card;
  /** The deck's cards that make it, as the deck names them. */
  makers: string[];
}

/** "Goblin Shaman 2/1", or just "Treasure" for a token without power and toughness. */
export const tokenLabel = (c: Card) => (c.power !== undefined && c.toughness !== undefined ? `${c.name} ${c.power}/${c.toughness}` : c.name);

export const tokenIdsOf = (entries: ResolvedEntry[]) => [...new Set(entries.flatMap((e) => e.card?.tokenIds ?? []))];

/**
 * The deck's tokens by name. Every set prints its own Treasure, so cards from
 * different sets point at different printings: those count as one token.
 */
export function deckTokens(entries: ResolvedEntry[], known: Map<string, Card>): DeckToken[] {
  const byToken = new Map<string, DeckToken>();
  for (const e of entries) {
    for (const id of e.card?.tokenIds ?? []) {
      const card = known.get(id);
      if (!card) continue;
      const token = byToken.get(card.oracleId) ?? { card, makers: [] };
      if (!token.makers.includes(e.name)) token.makers.push(e.name);
      byToken.set(card.oracleId, token);
    }
  }
  return [...byToken.values()].sort((a, b) => tokenLabel(a.card).localeCompare(tokenLabel(b.card)));
}
