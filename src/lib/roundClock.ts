// The round's clock during a match at a real table. Only the moment it ends is
// kept, in this browser's storage, so it stays right through a locked phone or
// a closed app.

/** Round lengths offered, in minutes. 50 is the usual one for a best of three. */
export const ROUND_LENGTHS = [40, 50, 60] as const;
export type RoundLength = (typeof ROUND_LENGTHS)[number];

const MINUTE = 60_000;
/** From here on the clock stands out. */
const WARN_MS = 5 * MINUTE;

export const clockEnd = (minutes: number, now: number) => now + minutes * MINUTE;

/** Moves the end, to match the clock on the wall. Once time is up, added minutes count from now, as a time extension does. */
export const shiftClock = (endsAt: number, minutes: number, now: number) => (minutes > 0 ? Math.max(endsAt, now) : endsAt) + minutes * MINUTE;

export type ClockPhase = 'running' | 'ending' | 'over';

export interface ClockFace {
  phase: ClockPhase;
  text: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const minutes = (seconds: number) => `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;

/** What the clock shows: time left, then how long ago time was called (for the first hour). */
export function clockFace(endsAt: number, now: number): ClockFace {
  const left = endsAt - now;
  if (left > 0) return { phase: left <= WARN_MS ? 'ending' : 'running', text: minutes(Math.ceil(left / 1000)) };
  return { phase: 'over', text: left > -60 * MINUTE ? `Time +${minutes(Math.floor(-left / 1000))}` : 'Time' };
}

/** Milliseconds until the face changes. */
export const untilNextTick = (endsAt: number, now: number) => {
  const part = (endsAt - now) % 1000;
  return part > 0 ? part : 1000 + part;
};

// --- Storage ---------------------------------------------------------------

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageKey = (deckId: string) => `round-clock:${deckId}`;
const LENGTH_KEY = 'round-clock-length';

function read(key: string, store?: Store): number | undefined {
  try {
    const n = Number((store ?? localStorage).getItem(key) ?? NaN);
    return Number.isFinite(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: number | undefined, store?: Store) {
  try {
    const s = store ?? localStorage;
    if (value === undefined) s.removeItem(key);
    else s.setItem(key, String(value));
  } catch {
    // Storage is full or blocked: the clock still runs while the page is open.
  }
}

/** When the round of this deck's live match ends, if it has a clock. */
export const loadClock = (deckId: string, store?: Store) => read(storageKey(deckId), store);
/** Keeps the clock, or forgets it when given none. */
export const storeClock = (deckId: string, endsAt: number | undefined, store?: Store) => write(storageKey(deckId), endsAt, store);

/** The length picked for the last match, so a tournament player picks it once. */
export const loadLength = (store?: Store) => ROUND_LENGTHS.find((l) => l === read(LENGTH_KEY, store));
export const storeLength = (length: RoundLength | undefined, store?: Store) => write(LENGTH_KEY, length, store);
