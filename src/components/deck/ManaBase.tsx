import { Fragment, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { manaBase } from '../../lib/manaBase';
import { castability, type Castability } from '../../lib/castability';
import { isLand, type ResolvedEntry } from '../../lib/stats';
import { landModel } from '../../lib/lands';
import { landAdvice, landCount } from '../../lib/landCount';
import { ManaCost } from '../ManaCost';
import { Button, Panel, pct } from '../ui';
import { ManaSuggestDialog } from './ManaSuggestDialog';
import { COLOR_NAMES, COLOR_VARS } from './palette';

const TARGET = 0.9;

/** How the land count compares with what the curve asks for. */
export function LandCountNote({ entries, format }: { entries: ResolvedEntry[]; format: string }) {
  const c = landCount(entries, format);
  if (!c) return null;
  const advice = landAdvice(c);
  const parts = [
    `${c.lands} land${c.lands === 1 ? '' : 's'}`,
    c.mdfcs ? `plus ${c.mdfcs} double-faced spell${c.mdfcs === 1 ? '' : 's'} with a land back (about ${(c.effective - c.lands).toFixed(1)} lands' worth)` : '',
  ].filter(Boolean);
  return (
    <div className={`rounded-xl px-4 py-3 text-sm ${advice ? 'bg-warn-bg' : 'bg-ink'}`} role={advice ? 'status' : undefined}>
      <span className={advice ? 'font-semibold text-warn' : 'font-semibold'}>{advice ?? 'Land count looks right for this curve'}</span>
      <span className="text-soft">{` · ${parts.join(' ')}; typical is ${c.low}–${c.high}.`}</span>
      <span className="mt-1 block text-[12px] leading-relaxed text-muted">
        {`From Frank Karsten's 2022 formula: ${c.commander ? '31.4 + 3.13 × average mana value' : c.limited ? '(19.6 + 1.9 × average mana value) × ⅔ for 40 cards' : '19.6 + 1.9 × average mana value'}, minus about 0.28 per cheap ramp or card-draw spell (${c.accel} here). `}
        {c.allowance ? `${c.allowance}. ` : ''}
        {advice ? 'Treat it as a nudge, not a rule: swapping a land for a spell is your call, so the fixer below never changes how many lands you play.' : ''}
      </span>
    </div>
  );
}

/** Runs the simulation off the click that changed the deck, so editing stays snappy. */
function useCastability(entries: ResolvedEntry[], onPlay: boolean) {
  const [result, setResult] = useState<Castability[] | null>(null);
  const [busy, setBusy] = useState(true);
  const signature = entries.map((e) => `${e.quantity}${e.name}${e.card ? '' : '?'}`).join('|');
  useEffect(() => {
    setBusy(true);
    const t = setTimeout(() => {
      setResult(castability(entries, { onPlay }));
      setBusy(false);
    }, 150);
    return () => clearTimeout(t);
    // The signature captures everything about `entries` the simulation reads.
  }, [signature, onPlay]);
  return { result, busy };
}

function Sources({ entries }: { entries: ResolvedEntry[] }) {
  const rows = manaBase(entries);
  const [open, setOpen] = useState<string | null>(null);
  const tapped = entries.filter((e) => e.card && isLand(e.card) && landModel(e.card).tapped.kind !== 'never' && landModel(e.card).tapped.kind !== 'shock');
  if (!rows.length) return <p className="m-0 text-soft">No colored spells to check.</p>;
  return (
    <div className="min-w-0">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-[12px] text-muted">
              <th className="pb-2 pr-3 font-normal">Color</th>
              <th className="pb-2 pr-3 font-normal">Sources</th>
              <th className="pb-2 pr-3 font-normal">Wanted</th>
              <th className="pb-2 font-normal">Hardest cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const short = r.need - r.sources;
              const isOpen = open === r.color;
              return (
                <Fragment key={r.color}>
                  <tr className="border-t border-line">
                    <td className="py-2 pr-3">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(isOpen ? null : r.color)}
                        className="-ml-2 inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border-0 bg-transparent px-2 text-sm text-bone hover:bg-raised"
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}>
                          <path d="M3 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" />
                        </svg>
                        <span className="size-3 rounded-full" style={{ background: COLOR_VARS[r.color] }} aria-hidden="true" />
                        {COLOR_NAMES[r.color]}
                      </button>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{r.sources}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {r.need}
                      <span className={`ml-2 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${short > 0 ? 'bg-minus-bg text-minus' : 'bg-plus-bg text-plus'}`}>{short > 0 ? `${short} short` : 'OK'}</span>
                    </td>
                    <td className="py-2">
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <ManaCost cost={r.cost ?? ''} size={14} />
                        <span className="text-soft">{r.card}</span>
                      </span>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={4} className="pb-3">
                        <ul className="m-0 flex list-none flex-col gap-1 rounded-xl bg-ink p-3 text-[13px]">
                          {r.breakdown.map((l) => (
                            <li key={l.name} className="flex flex-wrap items-baseline gap-x-2">
                              <span className="w-6 text-right tabular-nums text-muted">{l.quantity}</span>
                              <span>{l.name}</span>
                              <span className="text-muted">{l.how}</span>
                              {l.tapped && <span className="rounded-full bg-warn-bg px-2 text-xs text-warn">{l.tapped === 'always' ? 'enters tapped' : 'sometimes tapped'}</span>}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="m-0 mt-3 text-[12px] leading-relaxed text-muted">
        {`Wanted: Frank Karsten's 2022 counts for 90% on curve. A fetchland counts for every color it can find in this deck. ${tapped.length ? `${tapped.reduce((n, e) => n + e.quantity, 0)} of your lands can enter tapped.` : ''}`}
      </p>
    </div>
  );
}

function Castable({ entries }: { entries: ResolvedEntry[] }) {
  const [onPlay, setOnPlay] = useState(true);
  const { result, busy } = useCastability(entries, onPlay);
  const [all, setAll] = useState(false);
  const shown = result && (all ? result : result.slice(0, 8));
  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[15px] font-semibold">
          Castable on curve
          {busy && <span className="ml-2 text-[12px] font-normal text-muted">updating…</span>}
        </h3>
        <div role="radiogroup" aria-label="Simulate" className="flex rounded-full bg-ink p-1">
          {[true, false].map((p) => (
            <button
              key={String(p)}
              type="button"
              role="radio"
              aria-checked={onPlay === p}
              onClick={() => setOnPlay(p)}
              className={`min-h-8 cursor-pointer rounded-full border-0 px-3 text-[13px] ${onPlay === p ? 'bg-bone font-semibold text-ink' : 'bg-transparent text-soft hover:text-bone'}`}
            >
              {p ? 'On the play' : 'On the draw'}
            </button>
          ))}
        </div>
      </div>
      {!shown ? (
        <p className="m-0 text-sm text-muted">Dealing hands…</p>
      ) : (
        <ul className={`m-0 flex list-none flex-col gap-2 p-0 transition-opacity ${busy ? 'opacity-60' : ''}`}>
          <AnimatePresence initial={false}>
            {shown.map((r) => {
              const tone = r.onCurve >= TARGET ? 'var(--color-plus)' : r.onCurve >= 0.8 ? 'var(--color-warn)' : 'var(--color-minus)';
              return (
                <motion.li layout key={`${r.name}-${r.cost}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <ManaCost cost={r.cost} size={14} />
                    <span className="truncate">{r.name}</span>
                    <span className="shrink-0 text-[12px] text-muted">{`turn ${r.turn}`}</span>
                  </span>
                  <span className="tabular-nums font-semibold" style={{ color: tone }} title={`${pct(r.overall)} of all games, counting ones that miss a land drop`}>
                    {pct(r.onCurve)}
                  </span>
                  <span className="relative col-span-2 h-1.5 overflow-hidden rounded-full bg-raised">
                    <motion.span className="absolute inset-y-0 left-0 rounded-full" style={{ background: tone }} initial={false} animate={{ width: `${r.onCurve * 100}%` }} transition={{ duration: 0.5, ease: 'easeOut' }} />
                    <span className="absolute inset-y-0 w-px bg-bone/60" style={{ left: `${TARGET * 100}%` }} aria-hidden="true" />
                  </span>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
      {result && result.length > 8 && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-3 min-h-9 cursor-pointer rounded-full border-0 bg-transparent px-0 text-sm font-semibold text-soft hover:text-bone">
          {all ? 'Show the 8 hardest' : `Show all ${result.length}`}
        </button>
      )}
      <p className="m-0 mt-3 text-[12px] leading-relaxed text-muted">
        2,000 simulated games per spell, counting only games where you made every land drop (the same basis as Karsten's 90%; the line marks it). Lands are played to cast that spell: fetches grab the
        missing color, tapped lands go down early, filter lands need another land to pay them. Mulligans, mana creatures and Treasure aren't modelled.
      </p>
    </div>
  );
}

export function ManaBase({ entries, format, colors, owned }: { entries: ResolvedEntry[]; format: string; colors: string[]; owned?: Map<string, number> }) {
  const [suggesting, setSuggesting] = useState(false);
  return (
    <Panel
      title="Mana base"
      className="w-full"
      action={
        <Button variant="outline" onClick={() => setSuggesting(true)}>
          Suggest land changes
        </Button>
      }
    >
      <ManaSuggestDialog entries={entries} format={format} colors={colors} owned={owned} open={suggesting} onClose={() => setSuggesting(false)} />
      <div className="mb-6">
        <LandCountNote entries={entries} format={format} />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] gap-8">
        <Sources entries={entries} />
        <Castable entries={entries} />
      </div>
    </Panel>
  );
}
