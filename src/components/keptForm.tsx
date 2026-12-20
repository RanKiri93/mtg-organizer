// A form whose unsaved contents wait on this device until saved or discarded.
import { useCallback, useEffect, useRef, useState } from 'react';
import { followSaved, isChanged, loadForm, storeForm, type FormState } from '../lib/formStore';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** For one deck and form name per mount. `saved` may change while the form is open. */
export function useKeptForm<T extends object>(deckId: string, name: string, saved: T, readable: (x: unknown) => x is T) {
  const [kept] = useState(() => loadForm(deckId, name, readable));
  const [state, setState] = useState<FormState<T>>(kept ?? { form: saved, base: saved });
  const [keptFrom, setKeptFrom] = useState(kept?.at);

  const current = followSaved(state, saved);
  if (current !== state) setState(current);

  const stored = useRef(state);
  const finished = useRef(false);
  useEffect(() => {
    // Opening the form isn't typing in it, so what was brought back keeps its date.
    if (finished.current || stored.current === state) return;
    stored.current = state;
    storeForm(deckId, name, isChanged(state) ? { ...state, at: Date.now() } : undefined);
  }, [deckId, name, state]);

  const set = useCallback((change: Partial<T>) => setState((s) => ({ ...s, form: { ...s.form, ...change } })), []);
  /** Back to the saved values. */
  const discard = () => {
    setState({ form: saved, base: saved });
    setKeptFrom(undefined);
  };
  /** Saved or cancelled: nothing left to keep, whatever still changes before the form closes. */
  const finish = () => {
    finished.current = true;
    storeForm(deckId, name, undefined);
  };
  return { form: current.form, base: current.base, set, discard, finish, keptFrom: isChanged(current) ? keptFrom : undefined };
}

export function KeptNotice({ at, onDiscard }: { at: number | undefined; onDiscard: () => void }) {
  if (at === undefined) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-warn-bg px-4 py-2.5 text-sm text-warn">
      <span>{`Not saved yet: what you wrote here on ${dateFormat.format(at)}.`}</span>
      <button type="button" onClick={onDiscard} className="min-h-9 cursor-pointer rounded-full border border-warn/50 bg-transparent px-4 font-semibold text-warn hover:bg-warn/10">
        Discard it
      </button>
    </div>
  );
}
