// Copies owned, looked up by card name in any spelling: a collection row named
// "Sink into Stupor // Soporific Springs" counts for a deck that lists
// "Sink into Stupor", and the other way round.
import { sameCardKey } from './scryfall';

/**
 * Copies each line of a deck is short of, main deck served first, so a card in
 * both boards never counts the same owned copy twice. `have` is the number of
 * cards in the deck that are covered.
 */
export function deckShortfall<T extends { name: string; quantity: number }>(main: T[], side: T[], owned: Map<string, number>) {
  const left = new Map<string, number>();
  let have = 0;
  const serve = (entries: T[]) =>
    new Map(
      entries.map((e) => {
        const key = sameCardKey(e.name);
        const free = left.get(key) ?? owned.get(key) ?? 0;
        const used = Math.min(free, Math.max(0, e.quantity));
        left.set(key, free - used);
        have += used;
        return [e.name, e.quantity - used] as const;
      }),
    );
  return { main: serve(main), side: serve(side), have };
}

export class OwnedMap extends Map<string, number> {
  constructor(rows: { name: string; quantity: number }[]) {
    super();
    for (const r of rows) this.set(r.name, (this.get(r.name) ?? 0) + r.quantity);
  }
  override get(name: string) {
    return super.get(sameCardKey(name));
  }
  override has(name: string) {
    return super.has(sameCardKey(name));
  }
  override set(name: string, quantity: number) {
    return super.set(sameCardKey(name), quantity);
  }
}
