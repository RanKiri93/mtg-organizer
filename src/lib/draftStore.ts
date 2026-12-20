// Deck edits that haven't been saved yet, kept in this browser's storage so a
// closed app, a reload or a look at another page doesn't lose them.
import type { DraftState, Lists, SwapPair } from './draft';

export interface KeptDraft {
  draft: DraftState;
  /** The reason typed for the change so far. */
  note: string;
  /** When it was last edited. */
  at: number;
}

/** Undo steps kept with a draft; older ones are let go to keep it small. */
export const KEPT_STEPS = 30;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageKey = (deckId: string) => `deck-draft:${deckId}`;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isList = (x: unknown) => Array.isArray(x) && x.every((e) => isObject(e) && typeof e.name === 'string' && typeof e.quantity === 'number');
const isLists = (x: unknown): x is Lists => isObject(x) && isList(x.main) && isList(x.side);
const isRef = (x: unknown) => isObject(x) && typeof x.name === 'string' && (x.board === 'main' || x.board === 'side');
const isSwaps = (x: unknown): x is SwapPair[] => Array.isArray(x) && x.every((s) => isObject(s) && isRef(s.out) && isRef(s.in));
const isSnapshot = (x: unknown) => isObject(x) && isLists(x.lists) && isSwaps(x.swaps);
const readable = (x: unknown): x is KeptDraft =>
  isObject(x) && typeof x.note === 'string' && typeof x.at === 'number' && isSnapshot(x.draft) && isObject(x.draft) && isLists(x.draft.base) && Array.isArray(x.draft.past) && x.draft.past.every(isSnapshot);

/** The deck's unsaved edits, if there are any that can still be read. */
export function loadDraft(deckId: string, store?: Store): KeptDraft | undefined {
  try {
    const kept: unknown = JSON.parse((store ?? localStorage).getItem(storageKey(deckId)) ?? 'null');
    return readable(kept) ? { ...kept, draft: { ...kept.draft, future: [] } } : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the edits, or forgets them when given none. False when the browser wouldn't store them. */
export function storeDraft(deckId: string, kept: KeptDraft | undefined, store?: Store): boolean {
  try {
    const s = store ?? localStorage;
    if (kept) s.setItem(storageKey(deckId), JSON.stringify({ ...kept, draft: { ...kept.draft, past: kept.draft.past.slice(-KEPT_STEPS), future: [] } }));
    else s.removeItem(storageKey(deckId));
    return true;
  } catch {
    return false;
  }
}
