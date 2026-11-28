import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cacheCards, ensureCards } from '../../data/repo';
import { db } from '../../data/db';
import { cardKey, searchCards, type Card } from '../../lib/scryfall';
import { estimateWork, type Package, type SuggestInput } from '../../lib/manaSuggest';
import { isLand, type ResolvedEntry } from '../../lib/stats';
import { findNeeds, spellColors, type Need, type NeedId } from '../../lib/deckNeeds';
import type { WorkerRequest } from '../../lib/suggest.worker';
import { Button, pct } from '../ui';
import { useEditor } from './editor';
import { ManaBuildTab } from './ManaBuildTab';
import { landAdvice, landCount } from '../../lib/landCount';

const CATEGORIES: { id: string; label: string; query: string; hint: string }[] = [
  { id: 'fetch', label: 'Fetch lands', query: 'is:fetchland', hint: 'Arid Mesa, Wooded Foothills…' },
  { id: 'shock', label: 'Shock lands', query: 'is:shockland', hint: 'untapped for 2 life' },
  { id: 'fast', label: 'Fast lands', query: 'is:fastland', hint: 'untapped early' },
  { id: 'check', label: 'Check lands', query: 'is:checkland', hint: 'untapped with the right basic' },
  { id: 'filter', label: 'Filter lands', query: 'is:filterland', hint: 'need another land to filter' },
  { id: 'pain', label: 'Pain lands', query: '(is:painland or is:horizonland)', hint: 'untapped, cost life' },
  { id: 'slow', label: 'Slow lands', query: 'is:slowland', hint: 'untapped later' },
  { id: 'surveil', label: 'Surveil lands', query: 'is:surveilland', hint: 'tapped' },
  { id: 'triome', label: 'Triomes', query: 'is:triome', hint: 'tapped, three colors' },
  { id: 'pathway', label: 'Pathways', query: 'is:pathway', hint: 'pick a side' },
  { id: 'budget', label: 'Budget tapped duals', query: '(is:gainland or is:scryland or is:bounceland)', hint: 'cheap, enter tapped' },
];
const DEFAULT_CATEGORIES = ['fetch', 'shock', 'fast', 'check', 'filter', 'pain'];
const PRICES: [string, number | null][] = [
  ['Any price', null],
  ['Up to $1', 1],
  ['Up to $5', 5],
  ['Up to $20', 20],
  ['Up to $50', 50],
];
const BASIC_FOR: Record<string, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };

const chip = (on: boolean) =>
  `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] transition-colors ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;

type Phase = { kind: 'form' } | { kind: 'running'; done: number; total: number; step: string } | { kind: 'results'; packages: Package[] } | { kind: 'error'; message: string };

function Settings({
  priceIdx,
  setPriceIdx,
  budget,
  setBudget,
  swaps,
  setSwaps,
  basics,
  setBasics,
  cats,
  setCats,
  ownedOnly,
  setOwnedOnly,
  hasCollection,
  needs,
  offNeeds,
  setOffNeeds,
  lands,
  locked,
  setLocked,
}: {
  priceIdx: number;
  setPriceIdx: (n: number) => void;
  budget: string;
  setBudget: (s: string) => void;
  swaps: number | null;
  setSwaps: (n: number | null) => void;
  basics: boolean;
  setBasics: (b: boolean) => void;
  cats: string[];
  setCats: (c: string[]) => void;
  ownedOnly: boolean;
  setOwnedOnly: (b: boolean) => void;
  hasCollection: boolean;
  needs: Need[];
  offNeeds: NeedId[];
  setOffNeeds: (n: NeedId[]) => void;
  lands: string[];
  locked: string[];
  setLocked: (l: string[]) => void;
}) {
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const toggle = (id: string) => setCats(cats.includes(id) ? cats.filter((c) => c !== id) : [...cats, id]);
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-2 text-[13px] text-muted">Price per card</legend>
        <div className="flex flex-wrap gap-1.5">
          {PRICES.map(([label], i) => (
            <button key={label} type="button" aria-pressed={priceIdx === i} className={chip(priceIdx === i)} onClick={() => setPriceIdx(i)}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-6">
        <label className="block">
          <span className="mb-2 block text-[13px] text-muted">Total budget (optional)</span>
          <span className="flex items-center gap-2">
            <span className="text-soft">$</span>
            <input
              inputMode="decimal"
              className="w-28 rounded-xl border border-line bg-ink px-3 py-2 text-bone placeholder:text-muted focus:border-[var(--deck-accent)] focus:outline-none"
              placeholder="no limit"
              value={budget}
              onChange={(e) => setBudget(e.target.value.replace(/[^\d.]/g, ''))}
            />
          </span>
        </label>
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 text-[13px] text-muted">Land swaps, at most</legend>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 6, 8].map((n) => (
              <button key={n} type="button" aria-pressed={swaps === n} className={`${chip(swaps === n)} w-11 px-0`} onClick={() => setSwaps(n)}>
                {n}
              </button>
            ))}
            <button type="button" aria-pressed={swaps === null} className={chip(swaps === null)} onClick={() => setSwaps(null)} title="Keep swapping while each swap still makes a real difference">
              No limit
            </button>
          </div>
        </fieldset>
      </div>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-2 text-[13px] text-muted">Lands to consider</legend>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={basics} className={chip(basics)} onClick={() => setBasics(!basics)} title="Swap basics for other basics">
            Basic lands
          </button>
          {CATEGORIES.map((c) => (
            <button key={c.id} type="button" aria-pressed={cats.includes(c.id)} className={chip(cats.includes(c.id))} onClick={() => toggle(c.id)} title={c.hint}>
              {c.label}
            </button>
          ))}
        </div>
      </fieldset>
      {needs.length > 0 && (
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 text-[13px] text-muted">We noticed</legend>
          <div className="flex flex-col gap-1.5">
            {needs.map((n) => {
              const on = !offNeeds.includes(n.id);
              const names = n.because.length > 3 ? `${n.because.slice(0, 3).join(' · ')} +${n.because.length - 3} more` : n.because.join(' · ');
              return (
                <label key={n.id} className="flex cursor-pointer items-start gap-3 text-[15px]">
                  <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--deck-accent)]" checked={on} onChange={() => setOffNeeds(flip(offNeeds, n.id))} />
                  <span>
                    {n.label}
                    <span className="block text-[13px] text-muted">{`${n.weight} cards: ${names}`}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="m-0 mt-2 text-[12px] text-muted">These only break ties between equally good color fixes, and add matching lands to the ones considered.</p>
        </fieldset>
      )}
      {lands.length > 0 && (
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 text-[13px] text-muted">Never swap out</legend>
          <div className="flex flex-wrap gap-1.5">
            {lands.map((name) => (
              <button key={name} type="button" aria-pressed={locked.includes(name)} className={chip(locked.includes(name))} onClick={() => setLocked(flip(locked, name))}>
                {name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <label className={`flex items-center gap-3 text-[15px] ${hasCollection ? '' : 'opacity-50'}`}>
        <input type="checkbox" className="size-5 accent-[var(--deck-accent)]" checked={ownedOnly} disabled={!hasCollection} onChange={(e) => setOwnedOnly(e.target.checked)} />
        <span>
          Only cards I own
          <span className="block text-[13px] text-muted">{hasCollection ? 'Cards you own are always counted as free.' : 'Add cards on the Collection page to use this.'}</span>
        </span>
      </label>
    </div>
  );
}

function Swaps({ pkg }: { pkg: Package }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {pkg.swaps.map((s, i) => (
        <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-minus-bg px-2.5 py-1 text-minus">{`−1 ${s.out}`}</span>
          <span className="text-muted" aria-label="replaced by">
            →
          </span>
          <span className="rounded-full bg-plus-bg px-2.5 py-1 text-plus">{`+1 ${s.in}`}</span>
          <span className="text-[13px] text-muted">{s.price ? `$${s.price.toFixed(2)}` : 'free'}</span>
          {s.reasons.length > 0 && <span className="basis-full pl-1 text-[13px] text-soft">{s.reasons.join(' · ')}</span>}
        </li>
      ))}
    </ul>
  );
}

function Result({ pkg, onApply }: { pkg: Package; onApply: () => void }) {
  // The spells that were weakest before, and where they land after.
  const after = new Map(pkg.after.map((r) => [`${r.name}|${r.cost}`, r.onCurve]));
  const rows = pkg.before.slice(0, 5);
  return (
    <motion.article layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-4 rounded-[var(--radius-panel)] border border-line bg-ink p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="m-0 font-display text-xl font-extrabold">{pkg.title}</h3>
          <p className="m-0 text-[13px] text-muted">{pkg.blurb}</p>
        </div>
        <span className="text-[15px] font-semibold">{pkg.cost ? `$${pkg.cost.toFixed(2)}` : 'Free'}</span>
      </div>
      <Swaps pkg={pkg} />
      <div>
        <div className="mb-2 flex items-baseline justify-between text-[13px]">
          <span className="text-muted">Weak spells, castable on curve</span>
          <span>
            {pct(pkg.scoreBefore)} → <strong className="text-plus">{pct(pkg.scoreAfter)}</strong>
          </span>
        </div>
        <table className="w-full border-collapse text-[13px]">
          <tbody>
            {rows.map((r) => {
              const a = after.get(`${r.name}|${r.cost}`) ?? r.onCurve;
              return (
                <tr key={`${r.name}|${r.cost}`} className="border-t border-line">
                  <td className="py-1.5 pr-3">{r.name}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums text-muted">{pct(r.onCurve)}</td>
                  <td className="w-6 py-1.5 text-center text-muted">→</td>
                  <td className={`py-1.5 text-right tabular-nums font-semibold ${a > r.onCurve + 0.01 ? 'text-plus' : a < r.onCurve - 0.01 ? 'text-minus' : ''}`}>{pct(a)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button onClick={onApply} className="self-start">
        Apply as draft
      </Button>
    </motion.article>
  );
}

export function ManaSuggestDialog({ entries, format, colors, owned, open, onClose }: { entries: ResolvedEntry[]; format: string; colors: string[]; owned?: Map<string, number>; open: boolean; onClose: () => void }) {
  const editor = useEditor();
  const ref = useRef<HTMLDialogElement>(null);
  const worker = useRef<Worker | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [tab, setTab] = useState<'fix' | 'build'>('fix');
  // Bumped on every open so the build tab starts from the deck as it is now.
  const [openCount, setOpenCount] = useState(0);
  const [priceIdx, setPriceIdx] = useState(2);
  const [budget, setBudget] = useState('');
  const [swaps, setSwaps] = useState<number | null>(2);
  const [basics, setBasics] = useState(true);
  const [cats, setCats] = useState(DEFAULT_CATEGORIES);
  const [ownedOnly, setOwnedOnly] = useState(false);
  const needs = useMemo(() => findNeeds(entries), [entries]);
  const count = useMemo(() => landCount(entries, format), [entries, format]);
  const landNote = landAdvice(count);
  const [offNeeds, setOffNeeds] = useState<NeedId[]>([]);
  const lands = useMemo(() => [...new Set(entries.filter((e) => e.card && isLand(e.card)).map((e) => e.name))].sort(), [entries]);
  const [locked, setLocked] = useState<string[]>([]);
  const activeNeeds = needs.filter((n) => !offNeeds.includes(n.id));
  const needQueries = [...new Set(activeNeeds.flatMap((n) => (n.query ? [n.query] : [])))];

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setOpenCount((n) => n + 1);
    }
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => () => worker.current?.terminate(), []);

  const close = () => {
    worker.current?.terminate();
    worker.current = null;
    if (phase.kind === 'running') setPhase({ kind: 'form' });
    onClose();
  };

  const run = async () => {
    setPhase({ kind: 'running', done: 0, total: 1, step: 'Finding lands on Scryfall…' });
    try {
      const ci = colors.join('').toLowerCase() || 'c';
      const chosen = CATEGORIES.filter((c) => cats.includes(c.id));
      const legal = format === 'other' ? '' : ` f:${format}`;
      const parts = [...chosen.map((c) => c.query), ...needQueries.map((q) => `(${q})`)];
      const candidates: Card[] = parts.length ? await searchCards(`t:land -t:basic id<=${ci}${legal} (${parts.join(' or ')})`) : [];
      await cacheCards(candidates);
      const basicNames = basics ? colors.map((c) => BASIC_FOR[c]).filter(Boolean) : [];
      await ensureCards(basicNames);
      const basicCards = (await db.cards.bulkGet(basicNames.map(cardKey))).filter((c): c is Card => !!c);
      if (!candidates.length && !basicCards.length) {
        setPhase({ kind: 'error', message: 'No lands match those choices. Allow more land types or a higher price.' });
        return;
      }
      const options = {
        maxPrice: PRICES[priceIdx][1],
        budget: budget ? Number(budget) : null,
        maxSwaps: swaps,
        owned: Object.fromEntries(owned ?? []),
        ownedOnly,
        locked: locked.filter((n) => lands.includes(n)),
      };
      const input: SuggestInput = { entries, candidates, basics: basicCards, options, needs: { list: activeNeeds, colors: spellColors(entries) } };
      const total = estimateWork(options, entries, basicCards.length > 0);
      setPhase({ kind: 'running', done: 0, total, step: `Testing swaps with ${candidates.length + basicCards.length} lands…` });
      worker.current?.terminate();
      const w = new Worker(new URL('../../lib/suggest.worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      w.onmessage = (e: MessageEvent<{ type: 'progress'; done: number } | { type: 'done'; result: Package[] }>) => {
        if (e.data.type === 'progress') {
          const done = e.data.done;
          setPhase((p) => (p.kind === 'running' ? { ...p, done } : p));
        } else {
          setPhase({ kind: 'results', packages: e.data.result });
          w.terminate();
          worker.current = null;
        }
      };
      w.onerror = () => setPhase({ kind: 'error', message: 'The simulation stopped unexpectedly. Try again.' });
      w.postMessage({ kind: 'fix', input } satisfies WorkerRequest);
    } catch (e) {
      setPhase({ kind: 'error', message: `Couldn't reach Scryfall: ${(e as Error).message}` });
    }
  };

  const apply = (pkg: Package) => {
    for (const s of pkg.swaps) editor.dispatch({ type: 'swap', out: { name: s.out, board: 'main' }, in: { name: s.in, board: 'main' } });
    close();
  };

  return (
    <dialog
      ref={ref}
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
      aria-labelledby="mana-suggest-title"
      className="m-auto max-h-[90dvh] w-[min(760px,calc(100vw-32px))] overflow-y-auto rounded-[var(--radius-hero)] border border-line bg-panel p-0 text-bone shadow-2xl backdrop:bg-ink/70 backdrop:backdrop-blur-sm"
    >
      <div className="flex flex-col gap-6 p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="mana-suggest-title" className="m-0 font-display text-[28px] font-extrabold leading-tight tracking-tight">
              Improve the mana base
            </h2>
            <p className="m-0 mt-1 text-[15px] text-soft">
              {tab === 'fix' ? 'One-for-one land swaps, tested by simulating games. Your land count stays the same.' : 'Start from the nonbasic lands you have and let the basics be worked out.'}
            </p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div role="tablist" aria-label="Mode" className="flex self-start rounded-full bg-ink p-1">
          {(
            [
              ['fix', 'Fix my mana'],
              ['build', 'Build from my lands'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`min-h-10 cursor-pointer rounded-full border-0 px-4 text-[15px] ${tab === id ? 'bg-bone font-semibold text-ink' : 'bg-transparent text-soft hover:text-bone'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'fix' && landNote && (
          <p className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
            {`${landNote}. These swaps keep your land count, so ${count!.verdict === 'many' ? 'consider cutting a land or two for spells' : 'consider adding a land or two'} as well; see Mana base for the numbers.`}
          </p>
        )}
        {tab === 'fix' ? (
        <AnimatePresence mode="wait">
          {phase.kind === 'form' || phase.kind === 'error' ? (
            <motion.div key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-6">
              <Settings
                {...{ priceIdx, setPriceIdx, budget, setBudget, swaps, setSwaps, basics, setBasics, cats, setCats, ownedOnly, setOwnedOnly, needs, offNeeds, setOffNeeds, lands, locked, setLocked }}
                hasCollection={!!owned && owned.size > 0}
              />
              {phase.kind === 'error' && (
                <p role="alert" className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">
                  {phase.message}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button onClick={run} disabled={!basics && !cats.length && !needQueries.length}>
                  Find suggestions
                </Button>
                <Button variant="ghost" onClick={close}>
                  Cancel
                </Button>
              </div>
            </motion.div>
          ) : phase.kind === 'running' ? (
            <motion.div key="running" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-3 py-6" role="status">
              <p className="m-0 text-[15px]">{phase.step}</p>
              <div className="h-2 overflow-hidden rounded-full bg-raised">
                <motion.div className="h-full rounded-full" style={{ background: 'var(--deck-stripe)' }} animate={{ width: `${Math.min(100, Math.max(4, (phase.done / phase.total) * 100))}%` }} />
              </div>
              <p className="m-0 text-[13px] text-muted">Each candidate swap is tested over a few hundred games per spell. This takes a few seconds.</p>
            </motion.div>
          ) : (
            <motion.div key="results" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-4">
              {phase.packages.length === 0 ? (
                <p className="m-0 text-[15px] text-soft">No swap within these limits makes a real difference. Your mana is already about as good as these lands allow, or try more land types or a higher price.</p>
              ) : (
                phase.packages.map((p) => <Result key={p.id} pkg={p} onApply={() => apply(p)} />)
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setPhase({ kind: 'form' })}>
                  Change options
                </Button>
              </div>
              <p className="m-0 text-[12px] leading-relaxed text-muted">
                Prices are Scryfall's USD prices; cards you own count as free. Applying a suggestion adds the swaps to your unsaved changes, so you can review them before saving.
              </p>
            </motion.div>
          )}
        </AnimatePresence>
        ) : (
          <ManaBuildTab key={openCount} entries={entries} format={format} colors={colors} owned={owned} onDone={close} />
        )}
      </div>
    </dialog>
  );
}
