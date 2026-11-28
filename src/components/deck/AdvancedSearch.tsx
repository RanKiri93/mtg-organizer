// Full card search with filters, opened from the decklist. Adds go into the
// unsaved draft (and complete a pending swap), like every other deck edit.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cacheCards } from '../../data/repo';
import { FORMATS } from '../../data/db';
import { searchPage, type Card, type SearchOrder } from '../../lib/scryfall';
import { EMPTY_FILTERS, activeCount, buildQuery, type ColorMode, type SearchFilters } from '../../lib/searchQuery';
import type { Board } from '../../lib/deckDiff';
import { ManaCost } from '../ManaCost';
import { Button } from '../ui';
import { useEditor } from './editor';

const TYPES = ['creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'planeswalker', 'land', 'battle'];
const ROLES: [string, string][] = [
  ['removal', 'Removal'],
  ['counterspell', 'Counterspell'],
  ['burn', 'Burn'],
  ['draw', 'Card draw'],
  ['cantrip', 'Cantrip'],
  ['discard', 'Discard'],
  ['board-wipe', 'Board wipe'],
  ['ramp', 'Ramp'],
  ['mana-rock', 'Mana rock'],
  ['mana-dork', 'Mana dork'],
  ['tutor', 'Tutor'],
  ['recursion', 'Recursion'],
  ['graveyard-hate', 'Graveyard hate'],
  ['lifegain', 'Lifegain'],
  ['evasion', 'Evasion'],
];
const RARITIES: [string, string][] = [
  ['common', 'Common'],
  ['uncommon', 'Uncommon'],
  ['rare', 'Rare'],
  ['mythic', 'Mythic'],
];
const COLOR_MODES: [ColorMode, string, string][] = [
  ['including', 'Including', 'Has at least these colors'],
  ['exactly', 'Exactly', 'These colors and no others'],
  ['atMost', 'At most', 'No colors outside these (colorless counts)'],
];
const ORDERS: [SearchOrder, string][] = [
  ['edhrec', 'Popular'],
  ['name', 'Name'],
  ['cmc', 'Mana value'],
  ['usd', 'Price'],
  ['released', 'Newest'],
  ['rarity', 'Rarity'],
  ['power', 'Power'],
];
const PRESETS: { label: string; set: Partial<SearchFilters> }[] = [
  { label: 'Cheap interaction', set: { roles: ['removal', 'counterspell'], mvMax: '2' } },
  { label: 'Card draw', set: { roles: ['draw', 'cantrip'] } },
  { label: 'Early threats', set: { types: ['creature'], mvMax: '3' } },
  { label: 'Lands', set: { types: ['land'], extra: '-t:basic' } },
  { label: 'Graveyard hate', set: { roles: ['graveyard-hate'] } },
  { label: 'Sweepers', set: { roles: ['board-wipe'] } },
];

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const chip = (on: boolean) =>
  `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] transition-colors ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;
const input = 'w-full rounded-xl border border-line bg-ink px-3 py-2 text-[15px] text-bone placeholder:text-muted focus:border-[var(--deck-accent)] focus:outline-none';
const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-2 text-[13px] text-muted">{label}</legend>
      {children}
    </fieldset>
  );
}

function Filters({ f, set, deckColors, deckFormat }: { f: SearchFilters; set: (p: Partial<SearchFilters>) => void; deckColors: string[]; deckFormat: string }) {
  return (
    <div className="flex flex-col gap-6">
      <label className="block">
        <span className="mb-2 block text-[13px] text-muted">Rules text</span>
        <input className={input} placeholder="draw a card, flash…" value={f.text} onChange={(e) => set({ text: e.target.value })} />
      </label>

      <Field label="Type">
        <div className="flex flex-wrap gap-1.5">
          {TYPES.map((t) => (
            <button key={t} type="button" aria-pressed={f.types.includes(t)} className={chip(f.types.includes(t))} onClick={() => set({ types: toggleIn(f.types, t) })}>
              {cap(t)}
            </button>
          ))}
        </div>
        <input aria-label="Subtype" className={`${input} mt-2`} placeholder="Subtype: goblin, equipment, aura…" value={f.subtype} onChange={(e) => set({ subtype: e.target.value })} />
      </Field>

      <Field label="Color">
        <div className="flex flex-wrap gap-1.5">
          {['W', 'U', 'B', 'R', 'G', 'C'].map((c) => {
            const on = f.colors.includes(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                aria-label={{ W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colorless' }[c]}
                onClick={() => set({ colors: toggleIn(f.colors, c) })}
                className={`inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-2 bg-ink transition ${on ? 'border-bone' : 'border-transparent opacity-45 hover:opacity-80'}`}
              >
                <ManaCost cost={`{${c}}`} size={24} />
              </button>
            );
          })}
        </div>
        <div role="radiogroup" aria-label="Color match" className="mt-2 flex w-fit rounded-full bg-ink p-1">
          {COLOR_MODES.map(([m, label, hint]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={f.colorMode === m}
              title={hint}
              onClick={() => set({ colorMode: m })}
              className={`min-h-8 cursor-pointer rounded-full border-0 px-3 text-[13px] ${f.colorMode === m ? 'bg-bone font-semibold text-ink' : 'bg-transparent text-soft hover:text-bone'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-sm text-soft">
          <input type="checkbox" className="size-4 accent-[var(--deck-accent)]" checked={!!f.fitColors} onChange={(e) => set({ fitColors: e.target.checked ? deckColors : null })} />
          <span>Playable in this deck's colors</span>
          <ManaCost cost={deckColors.map((c) => `{${c}}`).join('') || '{C}'} size={14} />
        </label>
      </Field>

      <Field label="Mana value">
        <div className="flex items-center gap-2">
          <input aria-label="Mana value from" inputMode="numeric" className={`${input} w-20`} placeholder="min" value={f.mvMin} onChange={(e) => set({ mvMin: e.target.value.replace(/\D/g, '') })} />
          <span className="text-muted">to</span>
          <input aria-label="Mana value to" inputMode="numeric" className={`${input} w-20`} placeholder="max" value={f.mvMax} onChange={(e) => set({ mvMax: e.target.value.replace(/\D/g, '') })} />
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[0, 1, 2, 3, 4, 5].map((n) => {
            const on = f.mvMin === String(n) && f.mvMax === String(n);
            return (
              <button key={n} type="button" aria-pressed={on} className={`${chip(on)} w-10 px-0`} onClick={() => set(on ? { mvMin: '', mvMax: '' } : { mvMin: String(n), mvMax: String(n) })}>
                {n}
              </button>
            );
          })}
          <button type="button" aria-pressed={f.mvMin === '6' && !f.mvMax} className={`${chip(f.mvMin === '6' && !f.mvMax)} px-3`} onClick={() => set(f.mvMin === '6' && !f.mvMax ? { mvMin: '' } : { mvMin: '6', mvMax: '' })}>
            6+
          </button>
        </div>
      </Field>

      <Field label="Role">
        <div className="flex flex-wrap gap-1.5">
          {ROLES.map(([tag, label]) => (
            <button key={tag} type="button" aria-pressed={f.roles.includes(tag)} className={chip(f.roles.includes(tag))} onClick={() => set({ roles: toggleIn(f.roles, tag) })}>
              {label}
            </button>
          ))}
        </div>
      </Field>

      <div className="flex flex-wrap gap-6">
        <label className="block">
          <span className="mb-2 block text-[13px] text-muted">Power at least</span>
          <input inputMode="numeric" className={`${input} w-20`} value={f.powMin} onChange={(e) => set({ powMin: e.target.value.replace(/\D/g, '') })} />
        </label>
        <label className="block">
          <span className="mb-2 block text-[13px] text-muted">Toughness at least</span>
          <input inputMode="numeric" className={`${input} w-20`} value={f.touMin} onChange={(e) => set({ touMin: e.target.value.replace(/\D/g, '') })} />
        </label>
      </div>

      <Field label="Rarity">
        <div className="flex flex-wrap gap-1.5">
          {RARITIES.map(([r, label]) => (
            <button key={r} type="button" aria-pressed={f.rarities.includes(r)} className={chip(f.rarities.includes(r))} onClick={() => set({ rarities: toggleIn(f.rarities, r) })}>
              {label}
            </button>
          ))}
        </div>
      </Field>

      <div className="flex flex-wrap gap-6">
        <label className="block">
          <span className="mb-2 block text-[13px] text-muted">Legal in</span>
          <select className={`${input} w-40 cursor-pointer`} value={f.format ?? ''} onChange={(e) => set({ format: e.target.value || null })}>
            <option value="">Any format</option>
            {FORMATS.filter((x) => x !== 'other').map((x) => (
              <option key={x} value={x}>
                {cap(x) + (x === deckFormat ? ' (this deck)' : '')}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-2 block text-[13px] text-muted">Price up to</span>
          <span className="flex items-center gap-2">
            <span className="text-soft">$</span>
            <input inputMode="decimal" className={`${input} w-24`} placeholder="any" value={f.maxPrice} onChange={(e) => set({ maxPrice: e.target.value.replace(/[^\d.]/g, '') })} />
          </span>
        </label>
      </div>

      <label className="block">
        <span className="mb-2 block text-[13px] text-muted">Set code</span>
        <input className={`${input} w-32`} placeholder="mh3" value={f.set} onChange={(e) => set({ set: e.target.value })} />
      </label>
      <label className="block">
        <span className="mb-2 block text-[13px] text-muted">
          More, in{' '}
          <a href="https://scryfall.com/docs/syntax" target="_blank" rel="noreferrer" className="text-soft underline">
            Scryfall syntax
          </a>
        </span>
        <input className={`${input} font-mono text-sm`} placeholder="keyword:flash is:spell" value={f.extra} spellCheck={false} onChange={(e) => set({ extra: e.target.value })} />
      </label>
    </div>
  );
}

function Stepper({ label, count, onAdd, onRemove, name }: { label: string; count: number; onAdd: () => void; onRemove: () => void; name: string }) {
  const btn = 'inline-flex size-8 pointer-coarse:size-10 cursor-pointer items-center justify-center rounded-full border-0 text-[17px] leading-none disabled:cursor-default disabled:opacity-30';
  return (
    <div className="flex items-center justify-between gap-1">
      <span className="text-[12px] text-muted">{label}</span>
      <span className="flex items-center gap-1">
        <button type="button" aria-label={`Remove one ${name} from ${label.toLowerCase()}`} disabled={!count} onClick={onRemove} className={`${btn} bg-raised text-bone hover:bg-line`}>
          −
        </button>
        <span className={`w-5 text-center text-sm tabular-nums ${count ? 'font-semibold text-bone' : 'text-muted'}`}>{count}</span>
        <button type="button" aria-label={`Add one ${name} to ${label.toLowerCase()}`} onClick={onAdd} className={`${btn} bg-[var(--deck-accent-soft)] text-bone hover:bg-[var(--deck-accent)] hover:text-ink`}>
          +
        </button>
      </span>
    </div>
  );
}

function Tile({ card, main, side, owned, format, onAdd, onRemove }: { card: Card; main: number; side: number; owned: number; format: string | null; onAdd: (b: Board) => void; onRemove: (b: Board) => void }) {
  const status = format ? card.legalities[format] : undefined;
  const illegal = !!format && format !== 'other' && status !== 'legal' && status !== 'restricted';
  const inDeck = main + side > 0;
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <div className={`relative overflow-hidden rounded-[4.75%/3.4%] bg-raised transition-shadow ${inDeck ? 'shadow-[0_0_0_3px_var(--deck-accent)]' : ''}`} style={{ aspectRatio: '63 / 88' }}>
        {card.image ? <img src={card.image} alt={card.name} loading="lazy" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center p-3 text-center text-sm">{card.name}</span>}
        <span className="absolute left-2 top-2 flex flex-wrap gap-1">
          {inDeck && <span className="rounded-full bg-ink/85 px-2 py-0.5 text-xs font-semibold text-bone backdrop-blur">{side ? `${main} + ${side}` : `${main} in deck`}</span>}
          {illegal && <span className="rounded-full bg-minus-bg/95 px-2 py-0.5 text-xs font-semibold text-minus">{status === 'banned' ? 'Banned' : 'Not legal'}</span>}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2 px-0.5 text-[12px]">
        <span className={owned ? 'text-plus' : 'text-muted'}>{owned ? `own ${owned}` : ' '}</span>
        <span className="tabular-nums text-muted">{card.priceUsd !== undefined ? `$${card.priceUsd.toFixed(2)}` : 'no price'}</span>
      </div>
      <div className="flex flex-col gap-1 px-0.5">
        <Stepper label="Main" name={card.name} count={main} onAdd={() => onAdd('main')} onRemove={() => onRemove('main')} />
        <Stepper label="Side" name={card.name} count={side} onAdd={() => onAdd('side')} onRemove={() => onRemove('side')} />
      </div>
    </li>
  );
}

type Results = { status: 'loading' | 'ready' | 'more' | 'error'; cards: Card[]; total: number; next?: string; error?: string };

function useSearch(rawQuery: string, order: SearchOrder, dir: 'auto' | 'asc' | 'desc', enabled: boolean) {
  const [r, setR] = useState<Results>({ status: 'loading', cards: [], total: 0 });
  const live = useRef(0);
  // Scryfall needs some query; with no filters at all, show every paper card.
  const query = rawQuery || 'game:paper';
  useEffect(() => {
    if (!enabled) return;
    const id = ++live.current;
    setR((p) => ({ ...p, status: 'loading' }));
    const t = setTimeout(
      () =>
        searchPage(query, order, dir).then(
          (page) => id === live.current && setR({ status: 'ready', ...page }),
          (e: Error) => id === live.current && setR({ status: 'error', cards: [], total: 0, error: e.message }),
        ),
      350,
    );
    return () => clearTimeout(t);
  }, [query, order, dir, enabled]);
  const more = () => {
    if (!r.next || r.status !== 'ready') return;
    const id = live.current;
    setR((p) => ({ ...p, status: 'more' }));
    searchPage(query, order, dir, r.next).then(
      (page) => id === live.current && setR((p) => ({ status: 'ready', cards: [...p.cards, ...page.cards], total: page.total, next: page.next })),
      () => id === live.current && setR((p) => ({ ...p, status: 'ready' })),
    );
  };
  return { ...r, more };
}

function DraftSummary() {
  const editor = useEditor();
  const shown = editor.changes.slice(-5);
  if (!editor.changes.length) return <span className="min-w-0 text-sm text-muted">Cards you add go into your unsaved changes.</span>;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px]">
      <span className="mr-1 font-semibold">{`${editor.changes.length} unsaved change${editor.changes.length === 1 ? '' : 's'}`}</span>
      <AnimatePresence initial={false}>
        {shown.map((c) => (
          <motion.span
            key={`${c.board}|${c.name}`}
            layout
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className={`max-w-48 truncate rounded-full px-2.5 py-1 max-sm:hidden ${c.delta > 0 ? 'bg-plus-bg text-plus' : 'bg-minus-bg text-minus'}`}
          >
            {`${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)} ${c.name}${c.board === 'side' ? ' (side)' : ''}`}
          </motion.span>
        ))}
      </AnimatePresence>
      {editor.changes.length > shown.length && <span className="text-muted max-sm:hidden">{`and ${editor.changes.length - shown.length} more`}</span>}
    </div>
  );
}

export function AdvancedSearch({ open, onClose, format, colors, owned }: { open: boolean; onClose: () => void; format: string; colors: string[]; owned?: Map<string, number> }) {
  const editor = useEditor();
  const ref = useRef<HTMLDialogElement>(null);
  const defaults = useMemo<SearchFilters>(() => ({ ...EMPTY_FILTERS, format: format === 'other' ? null : format, fitColors: colors }), [format, colors]);
  const [f, setF] = useState<SearchFilters>(defaults);
  const [order, setOrder] = useState<SearchOrder>('edhrec');
  const [desc, setDesc] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const set = (p: Partial<SearchFilters>) => setF((x) => ({ ...x, ...p }));
  const query = buildQuery(f);
  const results = useSearch(query, order, desc ? 'desc' : 'auto', open);
  const count = activeCount(f);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const qty = (board: Board, name: string) => editor.lists[board].find((e) => e.name === name)?.quantity ?? 0;
  const add = async (card: Card, board: Board) => {
    await cacheCards([card]);
    editor.add(card.name, board);
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="adv-search-title"
      className="m-auto h-[min(920px,calc(100dvh-32px))] max-h-none w-[min(1280px,calc(100vw-32px))] max-w-none overflow-hidden rounded-[var(--radius-hero)] border border-line bg-panel p-0 text-bone shadow-2xl backdrop:bg-ink/75 backdrop:backdrop-blur-sm max-sm:h-dvh max-sm:w-screen max-sm:rounded-none max-sm:border-0"
    >
      <div className="flex h-full flex-col">
        <header className="flex flex-col gap-3 border-b border-line p-4 sm:gap-4 sm:p-6">
          <div className="flex items-center justify-between gap-4">
            <h2 id="adv-search-title" className="m-0 font-display text-[26px] font-extrabold leading-tight tracking-tight sm:text-[30px]">
              Find cards
            </h2>
            <button type="button" onClick={onClose} aria-label="Close" className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="adv-search-name" className="sr-only">
              Card name
            </label>
            <input
              id="adv-search-name"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-2xl border border-line bg-ink px-4 py-3 text-[16px] sm:text-[17px] text-bone placeholder:text-muted focus:border-[var(--deck-accent)] focus:outline-none"
              placeholder="Card name, or use the filters"
              value={f.name}
              onChange={(e) => set({ name: e.target.value })}
            />
            <Button variant="outline" className="shrink-0 lg:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)}>
              {count ? `Filters (${count})` : 'Filters'}
            </Button>
          </div>
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => setF({ ...defaults, ...p.set })} className="min-h-8 shrink-0 cursor-pointer rounded-full border border-line bg-transparent px-3 text-xs text-soft hover:bg-raised">
                {p.label}
              </button>
            ))}
            {(count > 0 || f.format !== defaults.format || f.fitColors !== defaults.fitColors) && (
              <button type="button" onClick={() => setF(defaults)} className="min-h-8 shrink-0 cursor-pointer rounded-full border-0 bg-transparent px-3 text-xs font-semibold text-soft underline hover:text-bone">
                Clear filters
              </button>
            )}
          </div>
          {editor.swapOut && (
            <p role="status" className="m-0 rounded-xl bg-minus-bg/70 px-3.5 py-2 text-sm">
              Swapping out <strong>1 {editor.swapOut.name}</strong>: the next card you add replaces it.
            </p>
          )}
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className={`${showFilters ? 'max-lg:flex' : 'max-lg:hidden'} w-full shrink-0 flex-col overflow-y-auto border-line p-4 sm:p-6 lg:flex lg:w-[340px] lg:border-r`} aria-label="Filters">
            <Filters f={f} set={set} deckColors={colors} deckFormat={format} />
            <Button className="mt-6 lg:hidden" onClick={() => setShowFilters(false)}>
              {results.status === 'ready' ? `Show ${results.total.toLocaleString()} cards` : 'Show cards'}
            </Button>
          </aside>

          <section className={`${showFilters ? 'max-lg:hidden' : ''} flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6`} aria-label="Results" aria-busy={results.status === 'loading'}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 text-sm">
                <span className="font-semibold">{results.status === 'loading' ? 'Searching…' : results.status === 'error' ? 'Search failed' : `${results.total.toLocaleString()} card${results.total === 1 ? '' : 's'}`}</span>
                {query && (
                  <a href={`https://scryfall.com/search?q=${encodeURIComponent(query)}`} target="_blank" rel="noreferrer" className="ml-2 break-all font-mono text-xs text-muted no-underline hover:text-soft" title="Open this search on Scryfall">
                    {query}
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="adv-order" className="text-[13px] text-muted">
                  Sort
                </label>
                <select id="adv-order" className="min-h-9 cursor-pointer rounded-full border border-line bg-ink px-3 text-sm text-bone" value={order} onChange={(e) => setOrder(e.target.value as SearchOrder)}>
                  {ORDERS.map(([o, label]) => (
                    <option key={o} value={o}>
                      {label}
                    </option>
                  ))}
                </select>
                <button type="button" aria-pressed={desc} title="Reverse order" aria-label="Reverse order" onClick={() => setDesc((d) => !d)} className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full border border-line bg-transparent text-soft hover:bg-raised">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className={desc ? 'rotate-180' : ''}>
                    <path d="M12 4v16M6 14l6 6 6-6" />
                  </svg>
                </button>
              </div>
            </div>

            {results.status === 'error' ? (
              <p className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">{results.error ?? 'Something went wrong.'} Check the filters or the extra syntax.</p>
            ) : results.status !== 'loading' && results.cards.length === 0 ? (
              <p className="m-0 text-soft">No cards match. Try removing a filter.</p>
            ) : (
              <ul className={`m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-6 p-0 transition-opacity sm:grid-cols-[repeat(auto-fill,minmax(176px,1fr))] ${results.status === 'loading' ? 'opacity-50' : ''}`}>
                {results.cards.map((c) => (
                  <Tile
                    key={c.id}
                    card={c}
                    main={qty('main', c.name)}
                    side={qty('side', c.name)}
                    owned={owned?.get(c.key) ?? 0}
                    format={f.format ?? (format === 'other' ? null : format)}
                    onAdd={(b) => add(c, b)}
                    onRemove={(b) => editor.dispatch({ type: 'adjust', name: c.name, board: b, delta: -1 })}
                  />
                ))}
              </ul>
            )}
            {results.next && (
              <Button variant="outline" className="mx-auto mt-6" disabled={results.status === 'more'} onClick={results.more}>
                {results.status === 'more' ? 'Loading…' : `Show more (${(results.total - results.cards.length).toLocaleString()} left)`}
              </Button>
            )}
          </section>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 sm:px-6 sm:py-3">
          <DraftSummary />
          <div className="flex shrink-0 gap-2">
            {editor.canUndo && (
              <Button variant="ghost" onClick={() => editor.dispatch({ type: 'undo' })}>
                Undo
              </Button>
            )}
            <Button onClick={onClose}>Done</Button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
