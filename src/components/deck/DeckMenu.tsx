// The deck page's "More" menu: make a copy to try a variant on, compare with
// another deck, or delete.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Deck } from '../../data/db';
import { useDecks } from '../../data/repo';
import { copyName } from '../../lib/compareDecks';
import { Button, fieldClass } from '../ui';

const item = 'flex min-h-11 w-full cursor-pointer items-center rounded-xl border-0 bg-transparent px-3 text-left text-[15px] text-bone no-underline hover:bg-line';

export function DeckMenu({ deck, dirty, onCopy, onDelete }: { deck: Deck; /** There are unsaved edits, which the copy will take. */ dirty: boolean; onCopy: (name: string) => Promise<void>; onDelete: () => void }) {
  const decks = useDecks();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle');
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    setName(null);
    setState('idle');
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      button.current?.focus();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const copy = async (e: FormEvent) => {
    e.preventDefault();
    if (!name?.trim() || state === 'saving') return;
    setState('saving');
    try {
      await onCopy(name.trim());
    } catch {
      setState('error');
    }
  };

  return (
    <div className="relative max-sm:static" ref={ref}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-bone/40 bg-ink/40 px-5 text-[15px] font-semibold text-bone backdrop-blur-md hover:bg-bone/10"
      >
        More
      </button>
      {/* On phones it spans the picture, above the last row of buttons, wherever this button wrapped to. */}
      {open && (
        <div className="absolute bottom-full right-0 z-30 mb-2 w-64 rounded-2xl border border-line bg-raised p-1.5 shadow-2xl max-sm:inset-x-6 max-sm:bottom-[76px] max-sm:w-auto">
          {name === null ? (
            <>
              <button type="button" className={item} onClick={() => setName(copyName(deck.name, (decks ?? []).map((d) => d.name)))}>
                {dirty ? 'Save changes as a copy' : 'Make a copy'}
              </button>
              {(decks?.length ?? 0) > 1 && (
                <Link to={`/decks/${deck.id}/compare`} className={item}>
                  Compare with another deck
                </Link>
              )}
              <button type="button" className={`${item} text-minus`} onClick={onDelete}>
                Delete deck
              </button>
            </>
          ) : (
            <form onSubmit={copy} className="flex flex-col gap-3 p-2">
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-muted">Name of the copy</span>
                <input autoFocus onFocus={(e) => e.target.select()} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
              </label>
              <p className="m-0 text-[13px] text-soft">
                {dirty ? `The copy gets your unsaved changes. “${deck.name}” stays as it was last saved.` : 'Your notes and sideboard plans come along. Match results stay with this deck.'}
              </p>
              {state === 'error' && (
                <p role="alert" className="m-0 text-[13px] text-minus">
                  The copy couldn't be saved. Try again.
                </p>
              )}
              <Button type="submit" disabled={!name.trim() || state === 'saving'}>
                Create copy
              </Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
