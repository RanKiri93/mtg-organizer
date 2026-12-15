// Copies owned, looked up by card name in any spelling: a collection row named
// "Sink into Stupor // Soporific Springs" counts for a deck that lists
// "Sink into Stupor", and the other way round.
import { sameCardKey } from './scryfall';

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
