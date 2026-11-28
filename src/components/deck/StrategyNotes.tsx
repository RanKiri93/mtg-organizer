import { useEffect, useState } from 'react';
import type { Deck } from '../../data/db';
import { updateDeck } from '../../data/repo';
import { Panel } from '../ui';

const noteClass =
  'w-full resize-y rounded-xl border border-transparent bg-transparent p-2 -m-2 text-[15px] leading-relaxed text-soft placeholder:text-muted hover:border-line focus:border-mana-u focus:bg-ink focus:outline-none';

/** Free-text notes that save when the field loses focus. */
function Note({ id, label, value, placeholder, onSave }: { id: string; label: string; value: string; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-[15px] font-semibold">
        {label}
      </label>
      <textarea id={id} className={`${noteClass} min-h-28`} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={() => draft !== value && onSave(draft)} />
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
