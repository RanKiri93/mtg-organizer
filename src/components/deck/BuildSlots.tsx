// The slots of a deck being built: how many cards each role has against its
// target. Open a slot to see its cards and move one to another slot.
import { useState } from 'react';
import { updateDeck } from '../../data/repo';
import type { Deck, DeckBrief } from '../../data/db';
import type { ResolvedEntry } from '../../lib/stats';
import { SLOTS, SLOT_NAMES, fillSlots, guessSlot, type SlotFill, type SlotKey } from '../../lib/buildPlan';
import { useCardPreview } from '../CardPreview';

const round = 'size-8 shrink-0 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line disabled:cursor-not-allowed disabled:opacity-40';

function CardLine({ entry, slot, limit, onMove }: { entry: ResolvedEntry; slot: SlotKey; limit?: number; onMove: (to: SlotKey) => void }) {
  const preview = useCardPreview(entry.card?.image);
  const price = entry.card?.priceUsd;
  const tooDear = limit !== undefined && price !== undefined && price > limit;
  return (
    <li className="flex items-center gap-3 py-1.5 text-sm">
      <span className="w-5 shrink-0 text-right tabular-nums text-muted">{entry.quantity}</span>
      <span {...preview} className="min-w-0 flex-1 truncate">
        {entry.name}
      </span>
      {price !== undefined && (
        <span className={`shrink-0 whitespace-nowrap tabular-nums ${tooDear ? 'text-minus' : 'text-muted'}`} title={tooDear ? 'Over your per-card limit' : undefined}>
          {`$${price.toFixed(2)}`}
        </span>
      )}
      <label className="sr-only" htmlFor={`slot-${entry.name}`}>{`Slot for ${entry.name}`}</label>
      <select id={`slot-${entry.name}`} value={slot} onChange={(e) => onMove(e.target.value as SlotKey)} className="shrink-0 cursor-pointer rounded-lg border border-line bg-ink px-2 py-1 text-[13px] text-soft">
        {SLOTS.map((k) => (
          <option key={k} value={k}>
            {SLOT_NAMES[k]}
          </option>
        ))}
      </select>
    </li>
  );
}

function SlotRow({ fill, open, onToggle, onTarget, onMove, limit }: { fill: SlotFill; open: boolean; onToggle: () => void; onTarget: (n: number) => void; onMove: (name: string, to: SlotKey) => void; limit?: number }) {
  const share = fill.target ? Math.min(1, fill.count / fill.target) : fill.count ? 1 : 0;
  const state = fill.count > fill.target ? 'over' : fill.count === fill.target ? 'full' : 'short';
  return (
    <li className="border-b border-raised last:border-b-0">
      <div className="flex items-center gap-3 py-2">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left text-bone">
          <span className="w-[7.5em] shrink-0 text-[15px]">
            <span className={`mr-1.5 inline-block text-[11px] text-muted transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true">▶</span>
            {SLOT_NAMES[fill.key]}
          </span>
          <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-raised">
            <span className={`block h-full rounded-full ${state === 'over' ? 'bg-warn' : state === 'full' ? 'bg-plus' : 'bg-bone'}`} style={{ width: `${share * 100}%` }} />
          </span>
          <span className={`w-[4.5em] shrink-0 text-right tabular-nums ${state === 'over' ? 'text-warn' : state === 'full' ? 'text-plus' : 'text-soft'}`}>{`${fill.count}/${fill.target}`}</span>
        </button>
        <span className="flex shrink-0 items-center gap-1" role="group" aria-label={`Target for ${SLOT_NAMES[fill.key]}`}>
          <button type="button" className={round} disabled={fill.target <= 0} onClick={() => onTarget(fill.target - 1)} aria-label="Lower the target">
            −
          </button>
          <button type="button" className={round} onClick={() => onTarget(fill.target + 1)} aria-label="Raise the target">
            +
          </button>
        </span>
      </div>
      {open && (
        <div className="pb-3 pl-5">
          {fill.entries.length ? (
            <ul className="m-0 list-none p-0">
              {fill.entries.map((e) => (
                <CardLine key={e.name} entry={e} slot={fill.key} limit={limit} onMove={(to) => onMove(e.name, to)} />
              ))}
            </ul>
          ) : (
            <p className="m-0 py-1 text-sm text-muted">No cards here yet.</p>
          )}
        </div>
      )}
    </li>
  );
}

export function BuildSlots({ deck, brief, main }: { deck: Deck; brief: DeckBrief; main: ResolvedEntry[] }) {
  const [open, setOpen] = useState<SlotKey | null>(null);
  const fills = fillSlots(main, brief.targets, brief.placed);
  const targetSum = fills.reduce((n, f) => n + f.target, 0);
  const limit = brief.budgetPerCard;
  const tooDear = limit === undefined ? 0 : main.filter((e) => e.quantity > 0 && (e.card?.priceUsd ?? 0) > limit).length;

  const save = (changes: Partial<DeckBrief>) => updateDeck(deck.id, { brief: { ...brief, ...changes } });
  const setTarget = (key: SlotKey) => (n: number) => save({ targets: { ...brief.targets, [key]: Math.max(0, n) } });
  const move = (name: string, to: SlotKey) => {
    const placed = { ...brief.placed };
    // Back where the app would put it: forget the choice rather than store it.
    if (guessSlot(main.find((e) => e.name === name)?.card) === to) delete placed[name];
    else placed[name] = to;
    save({ placed });
  };

  return (
    <div className="mt-5 border-t border-raised pt-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="m-0 font-display text-lg font-semibold">Slots</h3>
        <span className={`text-[13px] ${targetSum === 60 ? 'text-muted' : 'text-warn'}`}>{`Targets add up to ${targetSum}${targetSum === 60 ? '' : ', not 60'}`}</span>
      </div>
      <p className="m-0 mb-2 text-[13px] text-muted">Cards are sorted by what they do. Open a slot to move a card the app put in the wrong place.</p>
      <ul className="m-0 list-none p-0">
        {fills.map((f) => (
          <SlotRow key={f.key} fill={f} open={open === f.key} onToggle={() => setOpen(open === f.key ? null : f.key)} onTarget={setTarget(f.key)} onMove={move} limit={limit} />
        ))}
      </ul>
      {tooDear > 0 && <p className="m-0 mt-2 text-[13px] text-minus">{`${tooDear} card${tooDear === 1 ? ' costs' : 's cost'} more than your $${limit!.toFixed(2)} limit per card.`}</p>}
    </div>
  );
}
