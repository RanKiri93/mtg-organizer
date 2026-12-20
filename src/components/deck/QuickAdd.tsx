import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cacheCards, ensureCards, useCard } from '../../data/repo';
import { db } from '../../data/db';
import { autocomplete, cardKey, searchCards, type Card } from '../../lib/scryfall';
import { similarQuery } from '../../lib/similar';
import type { Board } from '../../lib/deckDiff';
import type { CardRef } from '../../lib/draft';
import { ManaCost } from '../ManaCost';
import { useCardPreview } from '../CardPreview';
import { useEditor } from './editor';
import { AdvancedSearch } from './AdvancedSearch';

const SYNTAX = /[:<>=!]|\b(or|and)\b/i;
const formatName = (f: string) => f[0].toUpperCase() + f.slice(1);

/** Names → cards via autocomplete, or a full Scryfall search when the query uses search syntax. */
async function findCards(query: string): Promise<Card[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  if (SYNTAX.test(q)) {
    const cards = (await searchCards(q)).slice(0, 12);
    await cacheCards(cards);
    return cards;
  }
  const names = (await autocomplete(q)).slice(0, 8);
  if (!names.length) return [];
  await ensureCards(names);
  const cards = await db.cards.bulkGet(names.map(cardKey));
  return cards.filter((c): c is Card => !!c);
}

function Result({ card, active, format, owned, onPick, onHover }: { card: Card; active: boolean; format: string; owned: number; onPick: () => void; onHover: () => void }) {
  const preview = useCardPreview(card.image, card.backImage);
  const status = card.legalities[format];
  const illegal = format !== 'other' && status !== 'legal' && status !== 'restricted';
  return (
    <li
      role="option"
      aria-selected={active}
      className={`flex cursor-pointer items-center gap-3 rounded-xl p-2 ${active ? 'bg-line' : ''}`}
      onMouseDown={(e) => {
        e.preventDefault();
        onPick();
      }}
      onMouseEnter={onHover}
      {...preview}
    >
      {card.artCrop ? <img src={card.artCrop} alt="" className="h-10 w-14 shrink-0 rounded-md object-cover" loading="lazy" /> : <span className="h-10 w-14 shrink-0 rounded-md bg-raised" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{card.name}</span>
        <span className="block truncate text-xs text-muted">{card.typeLine}</span>
      </span>
      {illegal && <span className="shrink-0 rounded-full bg-minus-bg px-2 py-0.5 text-xs font-semibold text-minus">{`Not in ${formatName(format)}`}</span>}
      {owned > 0 && <span className="shrink-0 text-xs text-plus">{`own ${owned}`}</span>}
      {card.priceUsd !== undefined && <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted">{`$${card.priceUsd.toFixed(2)}`}</span>}
      <span className="hidden shrink-0 sm:inline">
        <ManaCost cost={card.manaCost} size={14} />
      </span>
    </li>
  );
}

function SearchBox({ format, colors, board, owned, onPick }: { format: string; colors: string[]; board: Board; owned?: Map<string, number>; onPick: (name: string) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Card[]>([]);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<'idle' | 'loading' | 'empty' | 'error'>('idle');
  const id = 'quick-add';

  useEffect(() => {
    let live = true;
    if (query.trim().length < 2) {
      setResults([]);
      setStatus('idle');
      return;
    }
    setStatus('loading');
    const t = setTimeout(
      () =>
        findCards(query).then(
          (r) => {
            if (!live) return;
            setResults(r);
            setActive(0);
            setStatus(r.length ? 'idle' : 'empty');
          },
          () => live && setStatus('error'),
        ),
      250,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const pick = (c: Card) => {
    onPick(c.name);
    setQuery('');
    setResults([]);
  };

  const ci = colors.join('').toLowerCase() || 'c';
  const legal = format === 'other' ? '' : ` f:${format}`;
  const filters: [string, string][] = [
    ['Lands for this deck', `t:land -t:basic id<=${ci}${legal} `],
    ['Cheap interaction', `id<=${ci}${legal} mv<=2 (otag:removal or otag:counterspell) `],
    ['Card draw', `id<=${ci}${legal} (otag:cantrip or otag:draw) `],
    ['Threats', `t:creature id<=${ci}${legal} mv<=3 `],
  ];

  return (
    <div className="relative min-w-0 flex-[1_1_320px]">
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-muted">
        {`Quick add to ${board === 'main' ? 'main deck' : 'sideboard'}`}
        <span className="ml-2 hidden text-muted/80 sm:inline">· names or Scryfall search syntax · press / to focus</span>
      </label>
      <input
        id={id}
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={`${id}-list`}
        autoComplete="off"
        spellCheck={false}
        className="w-full rounded-xl border border-line bg-ink px-3.5 py-2.5 text-[15px] text-bone placeholder:text-muted focus:border-[var(--deck-accent)] focus:outline-none"
        placeholder="Otawara, or t:land id<=ur f:modern"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setResults([]);
            (e.target as HTMLInputElement).blur();
            return;
          }
          if (!results.length) return;
          if (e.key === 'ArrowDown') setActive((a) => (a + 1) % results.length);
          else if (e.key === 'ArrowUp') setActive((a) => (a - 1 + results.length) % results.length);
          else if (e.key === 'Enter') pick(results[active]);
          else return;
          e.preventDefault();
        }}
        onBlur={() => setTimeout(() => setResults([]), 120)}
      />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {filters.map(([label, q]) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              setQuery(q);
              document.getElementById(id)?.focus();
            }}
            className="min-h-8 cursor-pointer rounded-full border border-line bg-transparent px-3 text-xs text-soft hover:bg-raised"
          >
            {label}
          </button>
        ))}
        {status === 'loading' && <span className="self-center text-xs text-muted">Searching…</span>}
        {status === 'empty' && <span className="self-center text-xs text-muted">No cards match.</span>}
        {status === 'error' && <span className="self-center text-xs text-minus">That search didn't work. Check the syntax.</span>}
      </div>
      {results.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-30 mt-1 max-h-[420px] w-full overflow-auto rounded-2xl border border-line bg-raised p-1.5 shadow-2xl">
          {results.map((c, i) => (
            <Result key={c.id} card={c} active={i === active} format={format} owned={owned?.get(c.key) ?? 0} onPick={() => pick(c)} onHover={() => setActive(i)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Suggestion({ card, onPick }: { card: Card; onPick: () => void }) {
  const preview = useCardPreview(card.image, card.backImage);
  return (
    <li>
      <button type="button" onClick={onPick} {...preview} className="group flex w-28 cursor-pointer flex-col gap-1 border-0 bg-transparent p-0 text-left text-bone">
        <span className="block aspect-[4/3] w-full overflow-hidden rounded-lg bg-raised">
          {card.artCrop && <img src={card.artCrop} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" loading="lazy" />}
        </span>
        <span className="line-clamp-2 text-xs leading-tight">{card.name}</span>
      </button>
    </li>
  );
}

/** Shown while swapping: what's going out, and cards that do a similar job. */
// `out` is a prop (not read from the editor) because the banner keeps rendering while it animates out after the swap ends.
function SwapBanner({ out, format, colors }: { out: CardRef; format: string; colors: string[] }) {
  const editor = useEditor();
  const card = useCard(out.name);
  const [similar, setSimilar] = useState<Card[] | null>(null);
  const query = useMemo(() => (card ? similarQuery(card, colors, format) : null), [card, colors, format]);

  useEffect(() => {
    if (!query) return;
    let live = true;
    setSimilar(null);
    searchCards(query)
      .then(async (r) => {
        const top = r.filter((c) => !editor.lists.main.some((e) => e.name === c.name && e.quantity > 0)).slice(0, 8);
        await cacheCards(top);
        if (live) setSimilar(top);
      })
      .catch(() => live && setSimilar([]));
    return () => {
      live = false;
    };
    // Only refetch when the card being replaced changes, not on every draft edit.
  }, [query]);

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="mb-5 rounded-2xl border border-minus/40 bg-minus-bg/60 p-4"
      role="status"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-[15px]">
          Swapping out <strong>1 {out.name}</strong>
          {out.board === 'side' && ' (sideboard)'}. Pick a replacement: a suggestion below, quick add, or + on any card.
        </p>
        <button type="button" onClick={editor.cancelSwap} className="min-h-9 cursor-pointer rounded-full border border-line bg-transparent px-4 text-sm text-soft hover:bg-raised">
          Cancel (Esc)
        </button>
      </div>
      <div className="mt-3">
        <div className="mb-2 text-[13px] text-muted">Similar cards{query && <code className="ml-2 text-xs opacity-70">{query}</code>}</div>
        {similar === null ? (
          <p className="m-0 text-sm text-muted">Looking for alternatives…</p>
        ) : similar.length === 0 ? (
          <p className="m-0 text-sm text-muted">No close matches. Try the quick add search.</p>
        ) : (
          <ul className="m-0 flex list-none gap-3 overflow-x-auto p-0 pb-1">
            {similar.map((c) => (
              <Suggestion key={c.id} card={c} onPick={() => editor.add(c.name, out.board)} />
            ))}
          </ul>
        )}
      </div>
    </motion.div>
  );
}

export function QuickAdd({ format, colors, owned }: { format: string; colors: string[]; owned?: Map<string, number> }) {
  const editor = useEditor();
  const [board, setBoard] = useState<Board>('main');
  const [searching, setSearching] = useState(false);
  const target = editor.swapOut?.board ?? board;
  return (
    <>
      <AnimatePresence>{editor.swapOut && <SwapBanner key={`${editor.swapOut.board}-${editor.swapOut.name}`} out={editor.swapOut} format={format} colors={colors} />}</AnimatePresence>
      <div className="mb-5 flex flex-wrap items-start gap-3">
        <SearchBox format={format} colors={colors} board={target} owned={owned} onPick={(name) => editor.add(name, target)} />
        <div role="radiogroup" aria-label="Add to" className="mt-6 flex rounded-full bg-ink p-1">
          {(['main', 'side'] as const).map((b) => (
            <button
              key={b}
              type="button"
              role="radio"
              aria-checked={target === b}
              disabled={!!editor.swapOut}
              onClick={() => setBoard(b)}
              className={`min-h-9 cursor-pointer rounded-full border-0 px-4 text-sm disabled:cursor-default ${target === b ? 'bg-bone font-semibold text-ink' : 'bg-transparent text-soft hover:text-bone'}`}
            >
              {b === 'main' ? 'Main deck' : 'Sideboard'}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setSearching(true)}
          className="mt-6 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-transparent px-4 text-sm font-semibold text-bone hover:bg-raised"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4M8 9h6M8 13h4" />
          </svg>
          Advanced search
        </button>
      </div>
      <AdvancedSearch open={searching} onClose={() => setSearching(false)} format={format} colors={colors} owned={owned} />
    </>
  );
}
