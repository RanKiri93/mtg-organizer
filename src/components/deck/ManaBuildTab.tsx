import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { landCount as countLands } from '../../lib/landCount';
import { ensureCards } from '../../data/repo';
import { db } from '../../data/db';
import { cardKey, type Card } from '../../lib/scryfall';
import { landModel } from '../../lib/lands';
import type { BuildResult, PoolLand } from '../../lib/manaBuild';
import { isLand, type ResolvedEntry } from '../../lib/stats';
import type { WorkerRequest } from '../../lib/suggest.worker';
import { CardSearch } from '../CardSearch';
import { PreviewName, useCardPreview } from '../CardPreview';
import { Button, pct } from '../ui';
import { useEditor } from './editor';

const BASIC_FOR: Record<string, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
const isBasicCard = (c?: Card) => !!c?.typeLine.includes('Basic');

/** A short tag for how a land behaves, so the pool reads at a glance. */
function landTag(card: Card): string {
  const m = landModel(card);
  if (m.fetch) return m.fetch.tapped ? 'fetch, tapped' : 'fetch';
  if (m.filter) return 'filter';
  return { never: 'untapped', always: 'tapped', shock: 'shock', fast: 'fast', check: 'check' }[m.tapped.kind];
}

const step = 'inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line disabled:cursor-not-allowed disabled:opacity-30';

function PoolRow({ land, onChange, onRemove }: { land: PoolLand; onChange: (max: number) => void; onRemove: () => void }) {
  const preview = useCardPreview(land.card.image, land.card.backImage);
  return (
    <li className="flex items-center gap-2 border-b border-raised py-1.5 text-sm" {...preview}>
      <button type="button" className={step} aria-label={`One fewer ${land.card.name}`} disabled={land.max <= 1} onClick={() => onChange(land.max - 1)}>
        −
      </button>
      <span className="w-5 text-center tabular-nums">{land.max}</span>
      <button type="button" className={step} aria-label={`One more ${land.card.name}`} disabled={land.max >= 4} onClick={() => onChange(land.max + 1)}>
        +
      </button>
      <PreviewName rowHovers name={land.card.name} card={land.card} className="ml-1 min-w-0 flex-1 truncate pointer-coarse:min-h-8" />
      <span className="shrink-0 rounded-full bg-raised px-2 py-0.5 text-xs text-soft">{landTag(land.card)}</span>
      {land.card.priceUsd !== undefined && <span className="hidden w-14 shrink-0 text-right text-xs tabular-nums text-muted sm:inline">{`$${land.card.priceUsd.toFixed(2)}`}</span>}
      <button type="button" className={`${step} bg-transparent`} aria-label={`Remove ${land.card.name} from the pool`} onClick={onRemove}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </li>
  );
}

type Phase = { kind: 'form' } | { kind: 'running'; done: number } | { kind: 'results'; result: BuildResult } | { kind: 'error'; message: string };

export function ManaBuildTab({ entries, format, colors, owned, onDone }: { entries: ResolvedEntry[]; format: string; colors: string[]; owned?: Map<string, number>; onDone: () => void }) {
  const editor = useEditor();
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);

  const currentLands = useMemo(() => entries.filter((e) => e.card && isLand(e.card)), [entries]);
  const currentCount = currentLands.reduce((n, e) => n + e.quantity, 0);
  const [pool, setPool] = useState<PoolLand[]>(() => currentLands.filter((e) => !isBasicCard(e.card)).map((e) => ({ card: e.card!, max: Math.min(4, e.quantity) })));
  const [landCount, setLandCount] = useState(currentCount);
  const typical = useMemo(() => countLands(entries, format), [entries, format]);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [note, setNote] = useState<string>();
  const poolTotal = pool.reduce((n, p) => n + p.max, 0);
  const spellCount = entries.filter((e) => !(e.card && isLand(e.card))).reduce((n, e) => n + e.quantity, 0);

  const addLand = async (name: string, max = 1) => {
    setNote(undefined);
    await ensureCards([name]);
    const card = await db.cards.get(cardKey(name));
    if (!card || !isLand(card)) return setNote(`${name} isn't a land.`);
    if (isBasicCard(card)) return setNote('Basics are added automatically; the pool is for nonbasic lands.');
    setPool((p) => (p.some((x) => x.card.name === card.name) ? p : [...p, { card, max: Math.min(4, Math.max(1, max)) }]));
  };

  const addOwned = async () => {
    setNote(undefined);
    const keys = await db.collection.toCollection().primaryKeys();
    const cards = (await db.cards.bulkGet(keys)).filter((c): c is Card => !!c && isLand(c) && !isBasicCard(c));
    // Lands whose identity fits the deck's colors and that make at least one of them (or fetch).
    const fits = cards.filter((c) => c.colorIdentity.every((x) => colors.includes(x)) && (landModel(c).fetch || [...landModel(c).colors].some((x) => colors.includes(x))));
    const fresh = fits.filter((c, i) => !pool.some((p) => p.card.name === c.name) && fits.findIndex((x) => x.name === c.name) === i);
    setPool((p) => [...p, ...fresh.map((card) => ({ card, max: Math.min(4, owned?.get(card.key) ?? 1) }))]);
    setNote(fresh.length ? `Added ${fresh.length} land${fresh.length === 1 ? '' : 's'} from your collection.` : 'No other lands in your collection fit these colors.');
  };

  const run = async () => {
    const basicNames = colors.map((c) => BASIC_FOR[c]).filter(Boolean);
    await ensureCards(basicNames);
    const basics = (await db.cards.bulkGet(basicNames.map(cardKey))).filter((c): c is Card => !!c);
    setPhase({ kind: 'running', done: 0 });
    worker.current?.terminate();
    const w = new Worker(new URL('../../lib/suggest.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<{ type: 'progress'; done: number } | { type: 'done'; result: BuildResult | null }>) => {
      if (e.data.type === 'progress') {
        const done = e.data.done;
        setPhase((p) => (p.kind === 'running' ? { kind: 'running', done } : p));
      } else {
        const result = e.data.result;
        setPhase(result ? { kind: 'results', result } : { kind: 'error', message: 'Add at least one land to the pool, or give the deck some colored spells.' });
        w.terminate();
        worker.current = null;
      }
    };
    w.onerror = () => setPhase({ kind: 'error', message: 'The simulation stopped unexpectedly. Try again.' });
    w.postMessage({ kind: 'build', input: { entries, pool, basics, landCount } } satisfies WorkerRequest);
  };

  const apply = (result: BuildResult) => {
    const changes = result.lands.filter((l) => l.quantity !== l.current).map((l) => ({ name: l.name, board: 'main' as const, delta: l.quantity - l.current }));
    editor.dispatch({ type: 'apply', changes });
    onDone();
  };

  return (
    <AnimatePresence mode="wait">
      {phase.kind === 'form' || phase.kind === 'error' ? (
        <motion.div key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-5">
          <p className="m-0 text-[15px] text-soft">List the nonbasic lands you can use. The rest is filled with basics, balanced by simulating games. Nonbasics stay unless basics clearly work better.</p>
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="m-0 text-[15px] font-semibold">{`Your nonbasic lands · ${poolTotal}`}</h3>
              <span className="text-[13px] text-muted">copies you can use</span>
            </div>
            {pool.length ? (
              <ul className="m-0 list-none p-0">
                {pool.map((p, i) => (
                  <PoolRow
                    key={p.card.name}
                    land={p}
                    onChange={(max) => setPool((all) => all.map((x, j) => (j === i ? { ...x, max } : x)))}
                    onRemove={() => setPool((all) => all.filter((_, j) => j !== i))}
                  />
                ))}
              </ul>
            ) : (
              <p className="m-0 text-sm text-muted">No nonbasic lands yet: the result will be all basics.</p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-[1_1_260px]">
              <CardSearch label="Add a land" placeholder="Stomping Ground, Sacred Foundry…" onPick={(name) => void addLand(name)} />
            </div>
            {owned && owned.size > 0 && (
              <Button variant="outline" onClick={addOwned}>
                Add lands I own
              </Button>
            )}
          </div>
          {note && (
            <p role="status" className="m-0 text-sm text-soft">
              {note}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] text-muted">Total lands</span>
            <button type="button" className={step} aria-label="One land fewer" disabled={landCount <= 10} onClick={() => setLandCount((n) => n - 1)}>
              −
            </button>
            <span className="w-6 text-center text-lg font-semibold tabular-nums">{landCount}</span>
            <button type="button" className={step} aria-label="One land more" disabled={landCount >= 30} onClick={() => setLandCount((n) => n + 1)}>
              +
            </button>
            <span className="text-[13px] text-muted">
              {landCount === currentCount ? `same as now` : `now ${currentCount}; the main deck becomes ${spellCount + landCount} cards`}
            </span>
            {typical && <span className="basis-full text-[13px] text-muted">{`Typical for this curve: ${typical.low}–${typical.high} lands, counting ${typical.mdfcs ? 'double-faced spells as part-lands and ' : ''}cheap ramp and card draw.`}</span>}
          </div>
          {poolTotal > landCount && <p className="m-0 text-[13px] text-warn">{`Your pool has more lands than slots, so the ${landCount} best fits are tried first.`}</p>}
          {phase.kind === 'error' && (
            <p role="alert" className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">
              {phase.message}
            </p>
          )}
          <div>
            <Button onClick={run} disabled={!colors.length}>
              Build mana base
            </Button>
          </div>
        </motion.div>
      ) : phase.kind === 'running' ? (
        <motion.div key="running" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-3 py-6" role="status">
          <p className="m-0 text-[15px]">Balancing basics and testing your lands…</p>
          <div className="h-2 overflow-hidden rounded-full bg-raised">
            {/* The number of steps isn't known up front; the bar fills toward an estimate and finishes on the result. */}
            <motion.div className="h-full rounded-full" style={{ background: 'var(--deck-stripe)' }} animate={{ width: `${Math.min(92, 6 + phase.done / 1.6)}%` }} />
          </div>
        </motion.div>
      ) : (
        <BuildResultView result={phase.result} onApply={() => apply(phase.result)} onBack={() => setPhase({ kind: 'form' })} />
      )}
    </AnimatePresence>
  );
}

function BuildResultView({ result, onApply, onBack }: { result: BuildResult; onApply: () => void; onBack: () => void }) {
  const after = new Map(result.after.map((r) => [`${r.name}|${r.cost}`, r.onCurve]));
  const total = result.lands.reduce((n, l) => n + l.quantity, 0);
  const changed = result.lands.some((l) => l.quantity !== l.current);
  return (
    <motion.div key="results" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-5">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-6">
        <div>
          <h3 className="m-0 mb-2 text-[15px] font-semibold">{`Lands · ${total}`}</h3>
          <ul className="m-0 list-none p-0 text-sm">
            {result.lands.map((l) => {
              const d = l.quantity - l.current;
              return (
                <li key={l.name} className="flex items-center gap-3 border-b border-raised py-1.5">
                  <span className={`w-5 text-right tabular-nums ${l.quantity ? '' : 'text-muted'}`}>{l.quantity}</span>
                  <span className={`min-w-0 flex-1 truncate ${l.quantity ? '' : 'text-muted line-through'}`}>{l.name}</span>
                  {d !== 0 && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${d > 0 ? 'bg-plus-bg text-plus' : 'bg-minus-bg text-minus'}`}>{d > 0 ? `+${d}` : `−${-d}`}</span>}
                </li>
              );
            })}
          </ul>
          {result.dropped.length > 0 && (
            <p className="m-0 mt-3 text-[13px] text-muted">
              {`Left out of your pool: ${result.dropped.map((d) => `${d.quantity} ${d.name}`).join(', ')}. Basics cast your spells more reliably in those slots.`}
            </p>
          )}
        </div>
        <div>
          <div className="mb-2 flex items-baseline justify-between text-[13px]">
            <span className="text-muted">All spells, castable on curve</span>
            <span>
              {pct(result.scoreBefore)} → <strong className={result.scoreAfter >= result.scoreBefore ? 'text-plus' : 'text-minus'}>{pct(result.scoreAfter)}</strong>
            </span>
          </div>
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {result.before.slice(0, 6).map((r) => {
                const a = after.get(`${r.name}|${r.cost}`) ?? r.onCurve;
                return (
                  <tr key={`${r.name}|${r.cost}`} className="border-t border-line">
                    <td className="py-1.5 pr-3">{r.name}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums text-muted">{pct(r.onCurve)}</td>
                    <td className="w-6 py-1.5 text-center text-muted">→</td>
                    <td className={`py-1.5 text-right font-semibold tabular-nums ${a > r.onCurve + 0.01 ? 'text-plus' : a < r.onCurve - 0.01 ? 'text-minus' : ''}`}>{pct(a)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onApply} disabled={!changed}>
          {changed ? 'Apply as draft' : 'Already your lands'}
        </Button>
        <Button variant="outline" onClick={onBack}>
          Change pool
        </Button>
      </div>
      <p className="m-0 text-[12px] leading-relaxed text-muted">Applying replaces the deck's lands with this list as unsaved changes, so you can review it before saving.</p>
    </motion.div>
  );
}
