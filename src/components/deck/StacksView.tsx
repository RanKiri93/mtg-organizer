import { useRef } from 'react';
import { motion } from 'motion/react';
import type { ResolvedEntry } from '../../lib/stats';
import { isLand } from '../../lib/stats';
import type { Board } from '../../lib/deckDiff';
import { useCardPreview, useTapPreview } from '../CardPreview';
import { useCardActions } from './Decklist';

const btn =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-ink/85 text-sm leading-none text-bone backdrop-blur-sm hover:bg-ink disabled:opacity-40';

function StackCard({ entry, board, saved, last }: { entry: ResolvedEntry; board: Board; saved: number; last: boolean }) {
  const a = useCardActions(entry.name, board);
  const preview = useCardPreview(entry.card?.image, entry.card?.backImage);
  const tap = useTapPreview(entry.card?.image, entry.card?.backImage);
  // On touch screens the first tap lifts a covered card out of the pile, showing its buttons; the next one opens it.
  const lifted = useRef(false);
  const delta = entry.quantity - saved;
  const removed = entry.quantity === 0;
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 300, damping: 28 }}
      // Every card but the last shows only its top strip (the name bar), like a pile on the table.
      className={`group relative aspect-[63/88] w-full ${last ? '' : '-mb-[118%]'} transition-transform duration-200 hover:z-10 hover:-translate-y-2 focus-within:z-10`}
      {...preview}
    >
      <div className={`h-full w-full overflow-hidden rounded-[7%] bg-raised shadow-[0_6px_16px_rgba(0,0,0,0.45)] ${a.swapping ? 'ring-2 ring-minus' : ''} ${removed ? 'opacity-40 grayscale' : ''}`}>
        {entry.card?.image ? (
          <img src={entry.card.image} alt={entry.name} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <span className="block p-2 text-xs">{entry.name}</span>
        )}
      </div>
      {tap && (
        <button
          type="button"
          aria-label={`Show ${entry.name}`}
          className="absolute inset-0 cursor-pointer rounded-[7%] border-0 bg-transparent p-0"
          onPointerDown={(e) => {
            lifted.current = last || !!e.currentTarget.parentElement?.contains(document.activeElement);
          }}
          // A keyboard or screen reader press (detail 0) has no pointer, and opens the card at once.
          onClick={(e) => (lifted.current || e.detail === 0 ? tap() : e.currentTarget.focus())}
        />
      )}
      <span className="pointer-events-none absolute left-1.5 top-[9%] rounded-full bg-ink/90 px-2 py-0.5 text-xs font-bold tabular-nums">{`${entry.quantity}×`}</span>
      {delta !== 0 && (
        <span className={`pointer-events-none absolute right-1.5 top-[9%] rounded-full px-2 py-0.5 text-xs font-bold ${delta > 0 ? 'bg-plus text-ink' : 'bg-minus text-ink'}`}>
          {delta > 0 ? `+${delta}` : `−${-delta}`}
        </span>
      )}
      <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
        <button type="button" className={btn} aria-label={`Remove one ${entry.name}`} disabled={removed} onClick={a.remove} {...a.hoverRemove}>
          −
        </button>
        <button type="button" className={btn} aria-label={`Add one ${entry.name}`} onClick={a.add} {...a.hoverAdd}>
          +
        </button>
        <button type="button" className={btn} aria-label={`Swap out one ${entry.name}`} disabled={removed} onClick={a.swap}>
          ⇄
        </button>
        <button type="button" className={btn} aria-label={`Move one ${entry.name} to ${board === 'main' ? 'sideboard' : 'main deck'}`} disabled={removed} onClick={a.move} {...a.hoverMove}>
          →
        </button>
      </div>
    </motion.div>
  );
}

function Stack({ label, entries, board, saved }: { label: string; entries: ResolvedEntry[]; board: Board; saved: Map<string, number> }) {
  const count = entries.reduce((n, e) => n + e.quantity, 0);
  return (
    <div className="flex min-w-0 flex-col">
      <div className="mb-2 text-[13px] font-semibold text-muted">{`${label} · ${count}`}</div>
      {entries.map((e, i) => (
        <StackCard key={e.name} entry={e} board={board} saved={saved.get(e.name) ?? 0} last={i === entries.length - 1} />
      ))}
    </div>
  );
}

export function StacksView({ main, side, savedMain, savedSide }: { main: ResolvedEntry[]; side: ResolvedEntry[]; savedMain: Map<string, number>; savedSide: Map<string, number> }) {
  const byName = (a: ResolvedEntry, b: ResolvedEntry) => a.name.localeCompare(b.name);
  const spells = main.filter((e) => !isLand(e.card));
  const buckets = new Map<string, ResolvedEntry[]>();
  for (const e of spells) {
    const mv = Math.min(7, Math.floor(e.card?.cmc ?? 0));
    const key = mv === 7 ? '7+' : String(mv);
    buckets.set(key, [...(buckets.get(key) ?? []), e]);
  }
  const columns = [...buckets].sort(([a], [b]) => parseInt(a) - parseInt(b));
  const lands = main.filter((e) => isLand(e.card)).sort(byName);

  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-x-3 gap-y-8">
        {columns.map(([mv, es]) => (
          <Stack key={mv} label={`MV ${mv}`} entries={es.sort(byName)} board="main" saved={savedMain} />
        ))}
        {lands.length > 0 && <Stack label="Lands" entries={lands} board="main" saved={savedMain} />}
      </div>
      {side.length > 0 && (
        <div>
          <h3 className="m-0 mb-3 text-[13px] font-semibold text-muted">{`Sideboard · ${side.reduce((n, e) => n + e.quantity, 0)}`}</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-3">
            {[...side].sort(byName).map((e) => (
              <Stack key={e.name} label={e.card?.typeLine.split('—')[0].trim() ?? ''} entries={[e]} board="side" saved={savedSide} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
