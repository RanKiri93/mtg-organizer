import { useMemo, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { ResolvedEntry } from '../../lib/stats';
import { CARD_TYPES, TYPE_PLURAL, primaryType } from '../../lib/stats';
import type { Board } from '../../lib/deckDiff';
import { deckShortfall } from '../../lib/owned';
import { formatProblem } from '../../lib/legality';
import { ManaCost } from '../ManaCost';
import { PreviewName, useCardPreview } from '../CardPreview';
import { Panel } from '../ui';
import { useEditor } from './editor';
import { QuickAdd } from './QuickAdd';
import { StacksView } from './StacksView';
import { StillNeeded } from './StillNeeded';

const stepClass =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-base leading-none text-bone hover:bg-line disabled:cursor-not-allowed disabled:opacity-30';
const reveal = 'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100';

const other = (b: Board): Board => (b === 'main' ? 'side' : 'main');

/** Shared +/−/swap/move behaviour for a card on a board (used by the list and the stacks view). */
export function useCardActions(name: string, board: Board) {
  const editor = useEditor();
  const hover = (delta: number, moveTo?: Board) => ({
    onMouseEnter: () => editor.setHover({ name, board, delta, moveTo }),
    onFocus: () => editor.setHover({ name, board, delta, moveTo }),
    onMouseLeave: () => editor.setHover(null),
    onBlur: () => editor.setHover(null),
  });
  return {
    swapping: editor.swapOut?.name === name && editor.swapOut.board === board,
    inSwapMode: !!editor.swapOut,
    remove: () => editor.dispatch({ type: 'adjust', name, board, delta: -1 }),
    add: () => editor.add(name, board),
    swap: () => editor.beginSwap({ name, board }),
    move: () => editor.dispatch({ type: 'move', name, from: board }),
    hoverRemove: hover(-1),
    hoverAdd: hover(1),
    hoverMove: hover(-1, other(board)),
  };
}

function Icon({ d }: { d: string }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const SWAP_ICON = 'M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7';
const MOVE_ICON = 'M5 12h14M13 6l6 6-6 6';

function Row({ entry, board, saved, short, format }: { entry: ResolvedEntry; board: Board; saved: number; short: number; format: string }) {
  const preview = useCardPreview(entry.card?.image, entry.card?.backImage);
  const a = useCardActions(entry.name, board);
  const delta = entry.quantity - saved;
  const removed = entry.quantity === 0;
  const illegal = removed ? undefined : formatProblem(entry.card, format);

  // Keyboard control of a focused row: +/− adjust, S swaps, M moves, arrows walk the list.
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = [...document.querySelectorAll<HTMLElement>('[data-deck-row]')];
    const i = rows.indexOf(e.currentTarget);
    const keys: Record<string, () => void> = {
      '+': a.add, '=': a.add, '-': a.remove, s: a.swap, m: a.move,
      ArrowDown: () => rows[i + 1]?.focus(), ArrowUp: () => rows[i - 1]?.focus(),
    };
    const run = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (run) {
      e.preventDefault();
      run();
    }
  };

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 10 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      data-deck-row=""
      tabIndex={0}
      aria-label={`${entry.quantity} ${entry.name}${delta ? `, ${delta > 0 ? '+' : '−'}${Math.abs(delta)} unsaved` : ''}`}
      onKeyDown={onKeyDown}
      className={`group relative flex items-center gap-1.5 rounded-lg border-b border-raised py-1.5 pr-1 text-sm focus:outline-none focus-visible:bg-raised focus-visible:ring-2 focus-visible:ring-[var(--deck-accent)] hover:bg-raised/60 ${a.swapping ? 'bg-minus-bg ring-1 ring-minus' : ''}`}
      {...preview}
    >
      <span className={reveal}>
        <button type="button" tabIndex={-1} className={stepClass} aria-label={`Remove one ${entry.name}`} disabled={removed} onClick={a.remove} {...a.hoverRemove}>
          −
        </button>
      </span>
      <span className={`w-5 text-center tabular-nums transition-colors ${removed ? 'text-muted' : 'text-soft'}`}>{entry.quantity}</span>
      <span className={reveal}>
        <button type="button" tabIndex={-1} className={stepClass} aria-label={`Add one ${entry.name}`} onClick={a.add} {...a.hoverAdd}>
          +
        </button>
      </span>
      <PreviewName rowHovers name={entry.name} card={entry.card} className={`ml-1 min-w-0 flex-1 truncate transition-colors duration-300 pointer-coarse:min-h-8 ${removed ? 'text-muted line-through' : ''}`} />
      <AnimatePresence>
        {delta !== 0 && (
          <motion.span
            key={delta > 0 ? 'up' : 'down'}
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.6, opacity: 0 }}
            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${delta > 0 ? 'bg-plus-bg text-plus' : 'bg-minus-bg text-minus'}`}
          >
            {delta > 0 ? `+${delta}` : `−${-delta}`}
          </motion.span>
        )}
      </AnimatePresence>
      {illegal && (
        <span className="shrink-0 rounded-full bg-minus-bg px-2 py-0.5 text-xs font-semibold text-minus" title={`${entry.name} is ${illegal} in ${format[0].toUpperCase() + format.slice(1)}`}>
          {illegal === 'banned' ? 'Banned' : 'Not legal'}
        </span>
      )}
      {short > 0 && delta === 0 && <span className="text-xs text-minus" title={`Your collection covers ${entry.quantity - short} of ${entry.quantity}`}>{`need ${short}`}</span>}
      {/* Overlaid on the mana cost while hovered, so the hidden icons never squeeze the card name. */}
      <span className={`absolute right-1 top-1/2 flex -translate-y-1/2 items-center rounded-full bg-raised shadow-[-12px_0_12px_var(--color-raised)] ${reveal}`}>
        <button type="button" tabIndex={-1} className={`${stepClass} bg-transparent`} aria-label={`Swap out one ${entry.name}`} title="Swap (S)" disabled={removed} onClick={a.swap}>
          <Icon d={SWAP_ICON} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          className={`${stepClass} bg-transparent`}
          aria-label={`Move one ${entry.name} to ${board === 'main' ? 'sideboard' : 'main deck'}`}
          title={`Move to ${board === 'main' ? 'sideboard' : 'main'} (M)`}
          disabled={removed}
          onClick={a.move}
          {...a.hoverMove}
        >
          <Icon d={MOVE_ICON} />
        </button>
      </span>
      {entry.card && !removed && <ManaCost cost={entry.card.manaCost} size={14} />}
    </motion.li>
  );
}

function Group({ title, entries, board, saved, short, format }: { title: string; entries: ResolvedEntry[]; board: Board; saved: Map<string, number>; short?: Map<string, number>; format: string }) {
  return (
    <div className="break-inside-avoid pb-4">
      <h3 className="m-0 mb-1 text-[13px] font-semibold text-muted">{`${title} · ${entries.reduce((n, e) => n + e.quantity, 0)}`}</h3>
      <ul className="m-0 list-none p-0">
        <AnimatePresence initial={false}>
          {entries.map((e) => (
            <Row key={e.name} entry={e} board={board} saved={saved.get(e.name) ?? 0} short={short?.get(e.name) ?? 0} format={format} />
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['/', 'Quick add'],
  ['+ / −', 'Add or remove (focused row)'],
  ['S', 'Swap focused card'],
  ['M', 'Move to the other board'],
  ['↑ ↓', 'Move between rows'],
  ['Ctrl Z / Ctrl ⇧ Z', 'Undo / redo'],
  ['Ctrl Enter', 'Save changes'],
  ['Esc', 'Cancel swap'],
];

function Shortcuts() {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="min-h-9 cursor-pointer rounded-full border border-line bg-transparent px-3 text-[13px] text-soft hover:bg-raised">
        Shortcuts
      </button>
      {open && (
        <dl className="absolute right-0 top-11 z-30 m-0 grid w-72 grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-2xl border border-line bg-raised p-4 text-[13px] shadow-2xl">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt>
                <kbd className="rounded-md border border-line bg-ink px-1.5 py-0.5 font-sans text-xs">{k}</kbd>
              </dt>
              <dd className="m-0 text-soft">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

const sortByCurve = (a: ResolvedEntry, b: ResolvedEntry) => (a.card?.cmc ?? 0) - (b.card?.cmc ?? 0) || a.name.localeCompare(b.name);
const toMap = (entries: { name: string; quantity: number }[]) => new Map(entries.map((e) => [e.name, e.quantity]));
const priceOf = (es: ResolvedEntry[]) => es.reduce((n, e) => n + (e.card?.priceUsd ?? 0) * e.quantity, 0);

export function Decklist({ deckId, main, side, owned, format, colors }: { deckId: string; main: ResolvedEntry[]; side: ResolvedEntry[]; owned?: Map<string, number>; format: string; colors: string[] }) {
  const editor = useEditor();
  const [view, setView] = useState<'list' | 'stacks'>(() => {
    try {
      return localStorage.getItem('decklist-view') === 'stacks' ? 'stacks' : 'list';
    } catch {
      return 'list';
    }
  });
  const pickView = (v: 'list' | 'stacks') => {
    setView(v);
    try {
      localStorage.setItem('decklist-view', v);
    } catch {
      /* storage blocked: keep the choice for this visit only */
    }
  };

  const savedMain = toMap(editor.saved.main);
  const savedSide = toMap(editor.saved.side);
  // Hide cards added and then removed again in this draft: nothing to show for them.
  const visible = (saved: Map<string, number>) => (e: ResolvedEntry) => e.quantity > 0 || (saved.get(e.name) ?? 0) > 0;
  const mainShown = main.filter(visible(savedMain));
  const sideShown = side.filter(visible(savedSide)).sort(sortByCurve);
  const groups = [...CARD_TYPES, 'Unknown' as const]
    .map((t) => ({ t, entries: mainShown.filter((e) => primaryType(e.card) === t).sort(sortByCurve) }))
    .filter((g) => g.entries.length);

  const ownedMap = owned?.size ? owned : undefined;
  const all = [...main, ...side];
  const needed = all.reduce((n, e) => n + e.quantity, 0);
  const short = ownedMap && deckShortfall(main, side, ownedMap);
  const value = priceOf(all);
  // The saved list, not the draft: cards added in a draft are offered to the wish list by the save bar.
  const savedEntries = useMemo(() => {
    const cards = new Map([...main, ...side].map((e) => [e.name, e.card]));
    return [...editor.saved.main, ...editor.saved.side].map((e) => ({ ...e, card: cards.get(e.name) }));
  }, [main, side, editor.saved]);

  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-[13px] text-muted">
        {[value > 0 && `≈ $${value.toFixed(0)}`, short && `Owned ${short.have} / ${needed}`].filter(Boolean).join(' · ')}
      </span>
      <div role="radiogroup" aria-label="Decklist view" className="flex rounded-full bg-ink p-1">
        {(['list', 'stacks'] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={view === v}
            onClick={() => pickView(v)}
            className={`min-h-8 cursor-pointer rounded-full border-0 px-3.5 text-[13px] ${view === v ? 'bg-bone font-semibold text-ink' : 'bg-transparent text-soft hover:text-bone'}`}
          >
            {v === 'list' ? 'List' : 'Stacks'}
          </button>
        ))}
      </div>
      <Shortcuts />
    </div>
  );

  return (
    <Panel title="Decklist" action={header}>
      {ownedMap && <StillNeeded key={deckId} deckId={deckId} entries={savedEntries} owned={ownedMap} />}
      <QuickAdd format={format} colors={colors} owned={ownedMap} />
      {view === 'list' ? (
        <div className="columns-[300px] gap-6">
          {groups.map((g) => (
            <Group key={g.t} title={TYPE_PLURAL[g.t]} entries={g.entries} board="main" saved={savedMain} short={short?.main} format={format} />
          ))}
          {sideShown.length > 0 && <Group title="Sideboard" entries={sideShown} board="side" saved={savedSide} short={short?.side} format={format} />}
        </div>
      ) : (
        <StacksView main={mainShown} side={sideShown} savedMain={savedMain} savedSide={savedSide} />
      )}
    </Panel>
  );
}
