import { useEffect, useId, useState } from 'react';
import { autocomplete } from '../lib/scryfall';
import { fieldClass } from './ui';

/** Card-name search backed by Scryfall's autocomplete endpoint. */
export function CardSearch({ onPick, label = 'Add a card', placeholder = 'Search card names…' }: { onPick: (name: string) => void; label?: string; placeholder?: string }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<string[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => autocomplete(query).then((r) => live && setResults(r.slice(0, 8))), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const pick = (name: string) => {
    onPick(name);
    setQuery('');
    setResults([]);
    setActive(0);
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-muted">
        {label}
      </label>
      <input
        id={id}
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={results.length ? `${id}-${active}` : undefined}
        autoComplete="off"
        className={fieldClass}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!results.length) return;
          if (e.key === 'ArrowDown') setActive((a) => (a + 1) % results.length);
          else if (e.key === 'ArrowUp') setActive((a) => (a - 1 + results.length) % results.length);
          else if (e.key === 'Enter') pick(results[active]);
          else if (e.key === 'Escape') setResults([]);
          else return;
          e.preventDefault();
        }}
      />
      {results.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-line bg-raised p-1 shadow-2xl">
          {results.map((name, i) => (
            <li
              key={name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`cursor-pointer rounded-lg px-3 py-2.5 text-[15px] ${i === active ? 'bg-line' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(name);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
