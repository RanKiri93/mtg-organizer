import { useEffect, useRef, useState } from 'react';
import { closestNames, sameCardKey } from '../lib/scryfall';

/** More than this many unknown names is a pasted mess, not typos: don't ask Scryfall about each one. */
const MAX_LOOKUPS = 25;

const pick =
  'inline-flex min-h-9 cursor-pointer items-center rounded-full border border-bone/40 bg-ink/40 px-3.5 text-[14px] font-semibold text-bone transition-colors hover:bg-bone/10';

/**
 * Names Scryfall didn't recognise, each with the real cards it may mean as
 * buttons that put that name into the list.
 */
export function NameFixes({ names: given, onFix }: { names: string[]; onFix: (from: string, to: string) => void }) {
  const names = [...new Map(given.map((n) => [sameCardKey(n), n])).values()];
  // Suggestions found so far, kept across renders so fixing one name doesn't look the others up again.
  const found = useRef(new Map<string, string[]>());
  const [, setVersion] = useState(0);
  const [failed, setFailed] = useState(false);
  const key = names.slice(0, MAX_LOOKUPS).join('\n');

  useEffect(() => {
    let live = true;
    (async () => {
      for (const name of key ? key.split('\n') : []) {
        if (!live) return;
        if (found.current.has(name)) continue;
        found.current.set(name, await closestNames(name));
        if (live) setVersion((v) => v + 1);
      }
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [key]);

  if (!names.length) return null;
  const anyFound = names.some((n) => found.current.get(n)?.length);

  return (
    <div role="alert" className="flex flex-col gap-2.5 rounded-xl bg-minus-bg px-4 py-3 text-sm">
      <p className="m-0 text-minus">
        Scryfall doesn't know {names.length === 1 ? 'this name' : `these ${names.length} names`}. {anyFound ? 'Tap the card you meant, or fix the spelling in the list.' : 'Fix the spelling in the list.'}
      </p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {names.map((name) => {
          const options = found.current.get(name);
          return (
            <li key={name} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="font-medium text-bone line-through decoration-minus/70">{name}</span>
              {options?.length ? (
                <>
                  <span className="text-muted">did you mean</span>
                  {options.map((to) => (
                    <button key={to} type="button" className={pick} onClick={() => onFix(name, to)}>
                      {to}
                    </button>
                  ))}
                </>
              ) : options ? (
                <span className="text-muted">no close match</span>
              ) : failed || !key.split('\n').includes(name) ? null : (
                <span className="text-muted">looking for a match…</span>
              )}
            </li>
          );
        })}
      </ul>
      {failed && <p className="m-0 text-muted">Couldn't reach Scryfall for suggestions.</p>}
    </div>
  );
}
