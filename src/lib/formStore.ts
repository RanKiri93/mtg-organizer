// Forms that haven't been saved yet (the full deck list, a sideboard plan),
// kept in this browser's storage so a closed app, a reload or a look at
// another page doesn't lose what was typed.
import { diffDeck, withoutEmpty } from './deckDiff';
import { rebaseDraft, startDraft, type Lists } from './draft';

export interface FormState<T> {
  form: T;
  /** The saved values each field was typed over. */
  base: T;
}
export interface KeptForm<T> extends FormState<T> {
  /** When it was last typed in. */
  at: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** One item per deck, holding its forms by name, so they can all be forgotten with the deck. */
const storageKey = (deckId: string) => `deck-forms:${deckId}`;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function readAll(deckId: string, store: Store): Record<string, unknown> {
  try {
    const all: unknown = JSON.parse(store.getItem(storageKey(deckId)) ?? 'null');
    return isObject(all) ? all : {};
  } catch {
    return {};
  }
}

export const isChanged = <T>(s: FormState<T>) => !same(s.form, s.base);

/** The unsaved form, if there is one that `readable` still understands. */
export function loadForm<T>(deckId: string, name: string, readable: (x: unknown) => x is T, store?: Store): KeptForm<T> | undefined {
  try {
    const kept = readAll(deckId, store ?? localStorage)[name];
    return isObject(kept) && typeof kept.at === 'number' && readable(kept.form) && readable(kept.base) ? { form: kept.form, base: kept.base, at: kept.at } : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps a form, or forgets it when given none. */
export function storeForm<T>(deckId: string, name: string, kept: KeptForm<T> | undefined, store?: Store) {
  try {
    const s = store ?? localStorage;
    const { [name]: _old, ...rest } = readAll(deckId, s);
    const all = kept ? { ...rest, [name]: kept } : rest;
    if (Object.keys(all).length) s.setItem(storageKey(deckId), JSON.stringify(all));
    else s.removeItem(storageKey(deckId));
  } catch {
    // Storage is full or turned off: the form still works, it just isn't kept.
  }
}

export function forgetForms(deckId: string, store?: Store) {
  try {
    (store ?? localStorage).removeItem(storageKey(deckId));
  } catch {
    // Nothing could have been kept either.
  }
}

/**
 * The form after the saved values changed underneath it (sync, another tab):
 * fields nobody typed in follow the saved value, the others stay as typed.
 */
export function followSaved<T extends object>(state: FormState<T>, saved: T): FormState<T> {
  const form = { ...state.form };
  const base = { ...state.base };
  for (const k of Object.keys(saved) as (keyof T)[]) {
    if (!same(form[k], base[k]) && !same(form[k], saved[k])) continue;
    form[k] = saved[k];
    base[k] = saved[k];
  }
  return same(form, state.form) && same(base, state.base) ? state : { form, base };
}

/** The typed list, with what the saved deck gained or lost since `base` worked in, so saving doesn't undo it. */
export function mergeTypedList(base: Lists, typed: Lists, saved: Lists): Lists {
  if (!diffDeck(base, saved).length) return typed;
  const next = rebaseDraft({ ...startDraft(base), lists: typed }, saved);
  return next ? { main: withoutEmpty(next.lists.main), side: withoutEmpty(next.lists.side) } : saved;
}
