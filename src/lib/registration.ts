// What the player writes at the top of a registration sheet. Name, player ID
// and event are remembered in this browser only, so the next sheet comes
// filled in; the date is today's unless changed.

export interface PlayerDetails {
  name: string;
  playerId: string;
  event: string;
}

export const PLAYER_STORAGE = 'registration-player';

const EMPTY: PlayerDetails = { name: '', playerId: '', event: '' };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The browser's storage; reading it can throw where storage is blocked. */
const browserStore = (): Store | undefined => globalThis.localStorage;

/** Saved details, or blanks when there are none or they can't be read. */
export function loadPlayerDetails(store?: Store): PlayerDetails {
  try {
    const saved = JSON.parse((store ?? browserStore())?.getItem(PLAYER_STORAGE) ?? 'null') as Partial<PlayerDetails> | null;
    if (!saved || typeof saved !== 'object') return { ...EMPTY };
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    return { name: text(saved.name), playerId: text(saved.playerId), event: text(saved.event) };
  } catch {
    return { ...EMPTY };
  }
}

export function savePlayerDetails(details: PlayerDetails, store?: Store): void {
  try {
    (store ?? browserStore())?.setItem(PLAYER_STORAGE, JSON.stringify({ name: details.name, playerId: details.playerId, event: details.event }));
  } catch {
    /* storage blocked: the sheet just won't be filled in next time */
  }
}

/** Today as the sheet shows it, e.g. "19 Dec 2026": no day/month order to misread. */
export function sheetDate(date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}
