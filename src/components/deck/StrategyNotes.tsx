import { useEffect, useRef, useState } from 'react';
import type { Deck } from '../../data/db';
import { updateDeck } from '../../data/repo';
import { Panel } from '../ui';

const noteClass =
  'w-full resize-y rounded-xl border border-transparent bg-transparent p-2 -m-2 text-[15px] leading-relaxed text-soft placeholder:text-muted hover:border-line focus:border-mana-u focus:bg-ink focus:outline-none';

/** How long after the last key a note saves itself. */
const SAVE_AFTER_MS = 1500;

/**
 * Free-text notes that save themselves: when the field loses focus, after a
 * pause in typing, and when the page is left or the app goes to the background,
 * none of which make the field lose focus first (a phone's back gesture, say).
 */
function Note({ id, label, value, placeholder, onSave }: { id: string; label: string; value: string; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  /** The text as last saved here or received, to tell typing from a change made elsewhere. */
  const known = useRef(value);
  const save = () => {
    if (draft === known.current) return;
    known.current = draft;
    onSave(draft);
  };
  const latest = useRef(save);
  latest.current = save;

  useEffect(() => {
    const before = known.current;
    if (value === before) return;
    known.current = value;
    // Text still being typed is not replaced; it saves over the other version.
    setDraft((d) => (d === before ? value : d));
  }, [value]);
  useEffect(() => {
    const t = setTimeout(() => latest.current(), SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [draft]);
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && latest.current();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      latest.current();
    };
  }, []);
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-[15px] font-semibold">
        {label}
      </label>
      <textarea id={id} className={`${noteClass} min-h-28`} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={save} />
    </div>
  );
}

export function StrategyNotes({ deck }: { deck: Deck }) {
  return (
    <Panel title="Strategy" className="flex-[1_1_380px]">
      <div className="flex flex-col gap-5">
        <Note
          id="game-plan"
          label="Game plan"
          value={deck.gamePlan}
          placeholder="How does this deck win? What are the key turns?"
          onSave={(gamePlan) => updateDeck(deck.id, { gamePlan })}
        />
        <Note
          id="mulligan"
          label="Mulligan"
          value={deck.mulligan}
          placeholder="Which hands do you keep, and which go back?"
          onSave={(mulligan) => updateDeck(deck.id, { mulligan })}
        />
      </div>
    </Panel>
  );
}
