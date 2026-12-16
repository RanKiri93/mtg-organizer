import { useEffect, useMemo, useState } from 'react';
import type { OwnedCard } from '../data/db';
import { ensureCards, importCollection } from '../data/repo';
import { planImport, readCollection, type ImportMode, type OwnedChange } from '../lib/importCollection';
import type { DeckEntry } from '../lib/parseDeck';
import { cardKey } from '../lib/scryfall';
import { Button } from './ui';

export interface ImportSource {
  name: string;
  text: string;
}

interface Checked {
  entries: DeckEntry[];
  /** Lines to hand back for correcting. */
  left: string[];
  onLists: number;
}

const copies = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'copy' : 'copies'}`;
const cardCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'card' : 'cards'}`;
const sum = (list: { quantity: number }[]) => list.reduce((n, e) => n + e.quantity, 0);
const CHANGES_SHOWN = 200;

const MODES: [ImportMode, string][] = [
  ['add', 'Add on top of what I have'],
  ['match', 'Make my collection match this file'],
];

function describe(mode: ImportMode, changes: OwnedChange[]): string {
  if (!changes.length) return 'Nothing would change.';
  const added = changes.reduce((n, c) => n + c.after - c.before, 0);
  if (mode === 'add') {
    const twice = changes.filter((c) => c.before > 0).length;
    return `Adds ${copies(added)}.${twice ? ` You already own ${twice === 1 ? 'one of these cards' : `${twice.toLocaleString()} of these cards`}; those counts go up.` : ''}`;
  }
  const part = (n: number, text: string) => (n ? [`${cardCount(n)} ${text}`] : []);
  return `${[
    ...part(changes.filter((c) => !c.before).length, 'added'),
    ...part(changes.filter((c) => c.before && c.after).length, 'with a new count'),
    ...part(changes.filter((c) => !c.after).length, 'removed'),
  ].join(', ')}.`;
}

/** Checks an exported file's card names, shows what importing it would change, and does it once confirmed. */
export function CollectionImport({ source, rows, onDone, onCancel }: { source: ImportSource; rows: OwnedCard[]; onDone: (changes: OwnedChange[], left: string[]) => void; onCancel: () => void }) {
  const [checked, setChecked] = useState<Checked>();
  const [progress, setProgress] = useState<[number, number]>();
  const [error, setError] = useState<string>();
  const [mode, setMode] = useState<ImportMode>('add');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const { entries, unparsed, onLists } = readCollection(source.text);
      if (!entries.length) throw new Error('No cards found in this file. Export your collection as CSV, or use lines like "4 Lightning Bolt".');
      const bad = new Set((await ensureCards(entries.map((e) => e.name), (done, total) => !cancelled && setProgress([done, total]))).map(cardKey));
      const good = entries.filter((e) => !bad.has(cardKey(e.name)));
      const left = [...entries.filter((e) => bad.has(cardKey(e.name))).map((e) => `${e.quantity} ${e.name}`), ...unparsed];
      if (!good.length) throw new Error('Scryfall doesn’t know any of the card names in this file.');
      if (!cancelled) setChecked({ entries: good, left, onLists });
    };
    check().catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [source]);

  const changes = useMemo(() => (checked ? planImport(rows, checked.entries, mode) : []), [rows, checked, mode]);

  const save = async () => {
    if (!checked) return;
    setSaving(true);
    try {
      onDone(await importCollection(checked.entries, mode), checked.left);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <section aria-label="Import a file" className="flex flex-col gap-3 rounded-2xl bg-ink p-4">
      <div className="min-w-0">
        <div className="truncate text-[15px] font-semibold">{source.name}</div>
        {checked && <div className="text-[13px] text-muted">{`${cardCount(sum(checked.entries))} · ${checked.entries.length.toLocaleString()} unique`}</div>}
      </div>

      {error ? (
        <p role="alert" className="m-0 text-sm text-minus">
          {error}
        </p>
      ) : !checked ? (
        <p role="status" className="m-0 text-sm text-soft">
          {progress && progress[1] > 75 ? `Checking names with Scryfall… ${progress[0].toLocaleString()} of ${progress[1].toLocaleString()}` : 'Checking names with Scryfall…'}
        </p>
      ) : (
        <>
          {rows.length > 0 && (
            <fieldset className="m-0 flex flex-col border-0 p-0">
              <legend className="sr-only">How to import</legend>
              {MODES.map(([m, label]) => (
                <label key={m} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[15px]">
                  <input type="radio" name="import-mode" className="size-4 shrink-0 accent-bone" checked={mode === m} onChange={() => setMode(m)} />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          <p role="status" className="m-0 text-sm text-soft">
            {describe(mode, changes)}
          </p>
          {rows.length > 0 && changes.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-soft">See every change</summary>
              <ul className="m-0 mt-2 max-h-60 list-none overflow-y-auto p-0">
                {changes.slice(0, CHANGES_SHOWN).map((c) => (
                  <li key={c.key} className="flex justify-between gap-3 border-b border-raised py-1 pr-2">
                    <span className="min-w-0 truncate">{c.name}</span>
                    <span className={`shrink-0 tabular-nums ${c.after > c.before ? 'text-plus' : 'text-minus'}`}>{`${c.before} → ${c.after}`}</span>
                  </li>
                ))}
                {changes.length > CHANGES_SHOWN && <li className="py-1 text-muted">{`and ${(changes.length - CHANGES_SHOWN).toLocaleString()} more`}</li>}
              </ul>
            </details>
          )}
          {checked.onLists > 0 && <p className="m-0 text-[13px] text-muted">{`Left out ${copies(checked.onLists)} that the file says are on a list, not in a binder. To include a list, export it by itself.`}</p>}
          {checked.left.length > 0 && <p className="m-0 text-[13px] text-warn">{`${checked.left.length.toLocaleString()} line${checked.left.length === 1 ? ' wasn’t' : 's weren’t'} recognised. You can fix ${checked.left.length === 1 ? 'it' : 'them'} after importing.`}</p>}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        {checked && !error && (
          <Button onClick={save} disabled={saving || !changes.length}>
            Import
          </Button>
        )}
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          {error ? 'Close' : 'Cancel'}
        </Button>
      </div>
    </section>
  );
}
