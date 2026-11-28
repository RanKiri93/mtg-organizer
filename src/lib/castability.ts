// Monte Carlo castability: deal many games and check, for each spell, how
// often its mana is available on curve. Lands are played sensibly for that
// spell: fetches grab the missing color, tapped lands go down early, and
// filter lands only work when another land can pay for them.
import type { Card } from './scryfall';
import { isLand, type Color, type ResolvedEntry } from './stats';
import { canFetch, entersUntapped, landModel, type LandModel } from './lands';
import { costHalves } from './manaBase';

export interface Castability {
  name: string;
  cost: string;
  turn: number;
  /** P(castable on turn `turn` | made every land drop until then). Karsten's 90% target is about this number. */
  onCurve: number;
  /** P(made every land drop and castable) without the condition. */
  overall: number;
}

// Small seeded PRNG so results don't jitter between renders.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Slot {
  /** A land card, or null for a non-land. */
  land: LandModel | null;
}

interface InPlay {
  model: LandModel;
  /** Entered tapped on this turn: can't be used for this turn's spell. */
  freshTapped: boolean;
}

/** Colors each land in play can make this turn (filter lands need another land able to pay their hybrid cost). */
function manaOptions(lands: InPlay[]): Color[][] {
  const usable = lands.filter((l) => !l.freshTapped);
  return usable.map((l, i) => {
    const opts = new Set(l.model.colors);
    const f = l.model.filter;
    if (f && usable.some((o, j) => j !== i && f.some((c) => o.model.colors.has(c)))) f.forEach((c) => opts.add(c));
    return [...opts];
  });
}

/** Can these lands pay the colored pips (each a set of acceptable colors) plus `generic`? */
export function canPay(options: Color[][], pips: Color[][], generic: number): boolean {
  if (options.length < pips.length + generic) return false;
  const used = new Array<boolean>(options.length).fill(false);
  const assign = (i: number): boolean => {
    if (i === pips.length) return true;
    for (let j = 0; j < options.length; j++) {
      if (!used[j] && options[j].some((c) => pips[i].includes(c))) {
        used[j] = true;
        if (assign(i + 1)) return true;
        used[j] = false;
      }
    }
    return false;
  };
  return assign(0);
}

/** How many of the colored pips these lands could pay at once (size of the best matching). */
function matchedPips(options: Color[][], pips: Color[][]): number {
  const owner = new Array<number>(options.length).fill(-1);
  const tryPip = (p: number, seen: boolean[]): boolean => {
    for (let j = 0; j < options.length; j++) {
      if (seen[j] || !options[j].some((c) => pips[p].includes(c))) continue;
      seen[j] = true;
      if (owner[j] === -1 || tryPip(owner[j], seen)) {
        owner[j] = p;
        return true;
      }
    }
    return false;
  };
  let n = 0;
  for (let p = 0; p < pips.length; p++) if (tryPip(p, new Array<boolean>(options.length).fill(false))) n++;
  return n;
}

const colorsOf = (m: LandModel): Color[] => [...m.colors, ...(m.filter ?? [])];

function simulateSpell(deck: Slot[], pips: Color[][], generic: number, turn: number, iterations: number, onPlay: boolean, seed: number) {
  const rand = mulberry32(seed);
  let hitDrops = 0;
  let castable = 0;
  const lib = deck.slice();
  for (let it = 0; it < iterations; it++) {
    for (let i = lib.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [lib[i], lib[j]] = [lib[j], lib[i]];
    }
    const library = lib.slice();
    const hand = library.splice(0, 7);
    const inPlay: InPlay[] = [];
    for (let t = 1; t <= turn; t++) {
      if (t > 1 || !onPlay) {
        const drawn = library.shift();
        if (drawn) hand.push(drawn);
      }
      for (const l of inPlay) l.freshTapped = false;
      const landsInHand = hand.map((s, i) => ({ s, i })).filter((x) => x.s.land);
      if (!landsInHand.length) continue;

      const current = inPlay.map((l) => colorsOf(l.model));
      const base = matchedPips(current, pips);
      const cards = inPlay.map((l) => l.model.card);
      const lastTurn = t === turn;
      // Score each land (resolving fetches to their best target) and play the best one.
      let best: { i: number; model: LandModel; tapped: boolean; libIndex: number; score: number } | null = null;
      for (const { s, i } of landsInHand) {
        const options: { model: LandModel; tapped: boolean; libIndex: number }[] = [];
        if (s.land!.fetch) {
          const f = s.land!.fetch;
          library.forEach((x, k) => {
            if (x.land && canFetch(f, x.land.card)) options.push({ model: x.land, tapped: f.tapped || !entersUntapped(x.land, cards), libIndex: k });
          });
          if (!options.length) options.push({ model: s.land!, tapped: false, libIndex: -1 });
        } else options.push({ model: s.land!, tapped: !entersUntapped(s.land!, cards), libIndex: -1 });
        for (const o of options) {
          // How many more of the spell's colored symbols this land lets us pay.
          const covers = matchedPips([...current, colorsOf(o.model)], pips) - base;
          // On the last turn an untapped land matters most; earlier, it's the turn to play tapped lands.
          const score = covers * 10 + (lastTurn ? (o.tapped ? -50 : 5) : o.tapped ? 2 : 0) + o.model.colors.size * 0.1;
          if (!best || score > best.score) best = { i, ...o, score };
        }
      }
      const b = best!;
      hand.splice(b.i, 1);
      if (b.libIndex >= 0) library.splice(b.libIndex, 1);
      inPlay.push({ model: b.model, freshTapped: b.tapped });
    }
    if (inPlay.length < turn) continue;
    hitDrops++;
    if (canPay(manaOptions(inPlay), pips, generic)) castable++;
  }
  return { onCurve: hitDrops ? castable / hitDrops : 0, overall: castable / iterations };
}

/** Castability on curve for every nonland card (and each half of split/adventure cards), worst first. */
export function castability(entries: ResolvedEntry[], { iterations = 2000, onPlay = true } = {}): Castability[] {
  const deck: Slot[] = entries.flatMap((e) => Array.from({ length: e.quantity }, () => ({ land: e.card && isLand(e.card) ? landModel(e.card) : null })));
  if (deck.length < 8) return [];
  const results: Castability[] = [];
  const seen = new Set<string>();
  entries.forEach((e, idx) => {
    const card: Card | undefined = e.card;
    if (!card || isLand(card) || e.quantity === 0) return;
    for (const half of costHalves(card)) {
      if (!half.pips.length) continue;
      const key = `${half.cost}|${half.turn}`;
      const turn = Math.min(half.turn, 8);
      // Same cost on the same turn gives the same answer; reuse it for every card that shares it.
      const twin = seen.has(key) ? results.find((r) => `${r.cost}|${r.turn}` === key) : undefined;
      const r = twin ?? { ...simulateSpell(deck, half.pips, half.generic, turn, iterations, onPlay, 1000 + idx), cost: half.cost, turn };
      seen.add(key);
      results.push({ name: card.name.includes(' // ') ? `${card.name.split(' // ')[costHalves(card).indexOf(half)]} (${card.name})` : card.name, cost: half.cost, turn, onCurve: r.onCurve, overall: r.overall });
    }
  });
  return results.sort((a, b) => a.onCurve - b.onCurve || a.name.localeCompare(b.name));
}
