import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { CardChange } from '../../lib/deckDiff';
import { formatChange } from '../../lib/deckDiff';
import { pairChanges } from '../../lib/draft';
import type { Check } from '../../lib/legality';
import type { KeyNumbers } from '../../lib/stats';
import { Button, pct } from '../ui';
import { useEditor } from './editor';

export interface BuyLine {
  name: string;
  quantity: number;
  price?: number;
}

const WISH_STORAGE = 'wishlist-on-save';
const loadWishPref = () => {
  try {
    return localStorage.getItem(WISH_STORAGE) === '1';
  } catch {
    return false;
  }
};

function Chip({ c }: { c: CardChange }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-[13px] ${c.delta > 0 ? 'bg-plus-bg text-plus' : 'bg-minus-bg text-minus'}`}>
      {formatChange(c)}
      {c.board === 'side' && <span className="opacity-70"> (side)</span>}
    </span>
  );
}

/** Swaps as "out → in" pairs, then the remaining single changes. */
export function ChangeList({ changes, swaps }: { changes: CardChange[]; swaps: Parameters<typeof pairChanges>[1] }) {
  const { pairs, singles } = pairChanges(changes, swaps);
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      <AnimatePresence initial={false}>
        {pairs.map((p) => (
          <motion.li layout key={`p-${p.out.board}-${p.out.name}-${p.in.board}-${p.in.name}`} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} className="inline-flex items-center gap-1 rounded-full bg-ink/60 p-0.5">
            {p.out.name === p.in.name ? (
              <span className="rounded-full bg-raised px-2.5 py-1 text-[13px]">{`${p.in.delta} ${p.in.name}: ${p.out.board === 'main' ? 'main → side' : 'side → main'}`}</span>
            ) : (
              <>
                <Chip c={p.out} />
                <span className="text-muted" aria-label="replaced by">→</span>
                <Chip c={p.in} />
              </>
            )}
          </motion.li>
        ))}
        {singles.map((c) => (
          <motion.li layout key={`s-${c.board}-${c.name}`} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}>
            <Chip c={c} />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

const fmtDelta = (n: number, digits = 0) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(digits)}`;

function Impact({ label, before, after, format, better }: { label: string; before: number; after: number; format: (n: number) => string; better?: 'up' | 'down' }) {
  const changed = format(before) !== format(after);
  const good = better && changed ? (after > before) === (better === 'up') : undefined;
  return (
    <span className="whitespace-nowrap">
      <span className="text-muted">{label} </span>
      {changed ? (
        <>
          {format(before)} → <span className={good === undefined ? '' : good ? 'text-plus' : 'text-minus'}>{format(after)}</span>
        </>
      ) : (
        format(after)
      )}
    </span>
  );
}

const keptFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const iconBtn = 'inline-flex size-9 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-soft hover:bg-line disabled:cursor-not-allowed disabled:opacity-30';

export function ChangesBar({
  before,
  after,
  counts,
  problems,
  staleGuides,
  priceDelta,
  toBuy,
  wishCount,
  onSave,
}: {
  before: KeyNumbers;
  after: KeyNumbers;
  counts: { main: [number, number]; side: [number, number] };
  problems: Check[];
  staleGuides: string[];
  priceDelta: number;
  toBuy: BuyLine[];
  /** Cards this change would put on the wish list (no basics, nothing owned). */
  wishCount: number;
  onSave: (note: string, addToWishlist: boolean) => Promise<void>;
}) {
  const editor = useEditor();
  const { note, setNote } = editor;
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  // Opt-in, and remembered: whoever ticks it once usually wants it every time.
  const [wish, setWish] = useState(loadWishPref);
  const wishRef = useRef(wish);
  wishRef.current = wish && wishCount > 0;

  const save = async () => {
    setSaving(true);
    try {
      await onSave(note, wishRef.current);
    } finally {
      setSaving(false);
    }
  };

  // Ctrl/Cmd+Enter saves from anywhere on the page, keeping the note typed so far.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const copyBuyList = async () => {
    const text = toBuy.map((b) => `${b.quantity} ${b.name}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      prompt('Copy your buy list:', text);
    }
  };

  const count = (label: string, [a, b]: [number, number]) => (a === b ? `${label} ${b}` : `${label} ${a} → ${b}`);
  const buyCost = toBuy.reduce((n, b) => n + (b.price ?? 0) * b.quantity, 0);

  return (
    <motion.div
      role="region"
      aria-label="Unsaved changes"
      className="fixed inset-x-0 bottom-0 z-40 px-4 transition-[right] duration-300 lg:right-[var(--chat-inset,0px)] pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:px-6"
      initial={{ y: 160, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 160, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 30 }}
    >
      <div className="mx-auto flex max-h-[60dvh] max-w-[1200px] flex-wrap items-end gap-x-5 gap-y-3 overflow-y-auto rounded-[var(--radius-panel)] border border-line bg-raised/95 p-4 shadow-[0_-12px_40px_rgba(0,0,0,0.5)] backdrop-blur-md">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            <span>{`Unsaved${editor.keptFrom ? ` since ${keptFormat.format(editor.keptFrom)}` : ''} · ${count('Main', counts.main)} · ${count('Side', counts.side)}`}</span>
            <span className="flex">
              <button type="button" className={iconBtn} aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={!editor.canUndo} onClick={() => editor.dispatch({ type: 'undo' })}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>
              </button>
              <button type="button" className={iconBtn} aria-label="Redo (Ctrl+Shift+Z)" title="Redo (Ctrl+Shift+Z)" disabled={!editor.canRedo} onClick={() => editor.dispatch({ type: 'redo' })}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></svg>
              </button>
            </span>
          </div>
          <ChangeList changes={editor.changes} swaps={editor.draft?.swaps ?? []} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            <Impact label="Keepable 7s" before={before.keepable} after={after.keepable} format={pct} better="up" />
            <Impact label="Avg. MV" before={before.avgMv} after={after.avgMv} format={(n) => n.toFixed(2)} />
            <Impact label="Lands" before={before.lands} after={after.lands} format={String} />
            <Impact label="Flood risk" before={before.flood} after={after.flood} format={pct} better="down" />
            {priceDelta !== 0 && (
              <span className="whitespace-nowrap">
                <span className="text-muted">Value </span>
                {`${fmtDelta(priceDelta, 2).replace(/^([+−±])/, '$1$')}`}
              </span>
            )}
            {toBuy.length > 0 && (
              <span className="flex items-center gap-2 whitespace-nowrap">
                <span>
                  <span className="text-muted">To buy </span>
                  {`${toBuy.reduce((n, b) => n + b.quantity, 0)} card${toBuy.length === 1 && toBuy[0].quantity === 1 ? '' : 's'}${buyCost ? ` ≈ $${buyCost.toFixed(2)}` : ''}`}
                </span>
                <button type="button" onClick={copyBuyList} className="cursor-pointer rounded-full border border-line bg-transparent px-2.5 py-0.5 text-xs text-soft hover:bg-line">
                  {copied ? 'Copied' : 'Copy buy list'}
                </button>
              </span>
            )}
          </div>
          {(problems.length > 0 || staleGuides.length > 0) && (
            <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-[13px]">
              {problems.map((p) => (
                <li key={p.text} className={`rounded-full px-2.5 py-1 ${p.severity === 'error' ? 'bg-minus-bg text-minus' : 'bg-warn-bg text-warn'}`}>
                  {p.text}
                </li>
              ))}
              {staleGuides.map((g) => (
                <li key={g} className="rounded-full bg-warn-bg px-2.5 py-1 text-warn">{`Sideboard plan vs ${g} uses cards you're cutting`}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex min-w-0 flex-[1_1_300px] flex-wrap items-center gap-2">
          {wishCount > 0 && (
            <label className="flex w-full cursor-pointer items-center gap-2 text-[13px] text-soft">
              <input
                type="checkbox"
                className="accent-[var(--deck-accent)]"
                checked={wish}
                onChange={(e) => {
                  setWish(e.target.checked);
                  try {
                    localStorage.setItem(WISH_STORAGE, e.target.checked ? '1' : '0');
                  } catch {
                    /* storage blocked */
                  }
                }}
              />
              {`Add ${wishCount} new card${wishCount === 1 ? '' : 's'} to my wish list`}
            </label>
          )}
          <label className="min-w-0 flex-[1_1_180px]">
            <span className="sr-only">Note for this change</span>
            <input
              className="w-full rounded-full border border-line bg-ink px-4 py-2.5 text-[15px] text-bone placeholder:text-muted focus:border-[var(--deck-accent)] focus:outline-none"
              placeholder="Why? (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.ctrlKey && !e.metaKey && save()}
            />
          </label>
          <Button variant="ghost" onClick={editor.discard} disabled={saving}>
            Discard
          </Button>
          <Button onClick={save} disabled={saving} title="Ctrl+Enter">
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
