import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Deck, DeckRevision, MatchResult } from '../../data/db';
import { useResolvedEntries } from '../../data/repo';
import { adjust, diffDeck, withoutEmpty, type CardChange } from '../../lib/deckDiff';
import type { Lists } from '../../lib/draft';
import { byOpponent, byVersion, formatRecord, outcome, record, winRate } from '../../lib/matches';
import { curveCounts, keyNumbers, type ResolvedEntry } from '../../lib/stats';
import { Button, Panel, pct } from '../ui';
import { ChangeList } from './ChangesBar';
import { useEditor } from './editor';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const SHOWN = 5;
const LABELS = ['0', '1', '2', '3', '4', '5', '6', '7+'];

const applyChanges = (lists: Lists, changes: CardChange[], sign: 1 | -1): Lists => {
  let next = lists;
  for (const c of changes) next = { ...next, [c.board]: adjust(next[c.board], c.name, sign * c.delta) };
  return next;
};

/** The deck's lists right after revision `index`: today's lists with every later change undone. */
function listsAt(deck: Deck, revisions: DeckRevision[], index: number): Lists {
  let lists: Lists = { main: deck.main, side: deck.side };
  for (let i = revisions.length - 1; i > index; i--) lists = applyChanges(lists, revisions[i].changes, -1);
  return { main: withoutEmpty(lists.main), side: withoutEmpty(lists.side) };
}

function Spark({ curve, compare }: { curve: number[]; compare?: number[] }) {
  const max = Math.max(1, ...curve, ...(compare ?? []));
  return (
    <span className="inline-flex h-7 items-end gap-[3px]" aria-hidden="true">
      {curve.map((n, i) => (
        <span key={i} className="relative w-[7px]">
          <span className="block rounded-t-[2px] bg-[var(--deck-accent-soft)]" style={{ height: Math.max(1, (n / max) * 28) }} />
          {compare && compare[i] !== n && <span className="absolute inset-x-0 bottom-0 border border-dashed border-muted" style={{ height: Math.max(1, (compare[i] / max) * 28) }} />}
        </span>
      ))}
    </span>
  );
}

export function Curve({ title, counts, max }: { title: string; counts: number[]; max: number }) {
  return (
    <figure className="m-0 min-w-0 flex-1">
      <figcaption className="mb-2 text-[13px] text-muted">{title}</figcaption>
      <div className="flex h-24 items-end gap-1.5">
        {counts.map((n, i) => (
          <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[11px]">{n}</span>
            <span className="block w-full rounded-t bg-[var(--deck-accent-soft)]" style={{ height: (n / max) * 70 }} />
            <span className="text-[11px] text-muted">{LABELS[i]}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

const tone = { win: 'bg-plus-bg text-plus', loss: 'bg-minus-bg text-minus', draw: 'bg-raised text-soft' };

/** How the deck did from this change until the next one, overall and against each opponent. */
function VersionRecord({ matches }: { matches: MatchResult[] }) {
  const total = record(matches);
  const rate = winRate(total);
  return (
    <p className="m-0 mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-soft">
      <span className={`rounded-full px-2.5 py-0.5 font-semibold tabular-nums ${tone[outcome({ won: total.wins, lost: total.losses })]}`}>{formatRecord(total)}</span>
      <span>{`with this version${rate === null ? '' : `, ${pct(rate)} won`}`}</span>
      <span className="text-muted [overflow-wrap:anywhere]">
        {byOpponent(matches)
          .map((r) => `${r.opponent} ${formatRecord(r)}`)
          .join(' · ')}
      </span>
    </p>
  );
}

/** Then-vs-now: curves, headline numbers and the card differences, with a way back. */
function Compare({ deck, then, label, onRestore }: { deck: Deck; then: Lists; label: string; onRestore: (changes: CardChange[]) => void }) {
  const thenMain = useResolvedEntries(then.main).entries;
  const nowMain = useResolvedEntries(deck.main).entries;
  const toNow = useMemo(() => diffDeck(then, deck), [then, deck]);
  const back = useMemo(() => diffDeck(deck, then), [then, deck]);
  if (!thenMain || !nowMain) return <p className="m-0 text-sm text-muted">Loading…</p>;
  const a = keyNumbers(thenMain);
  const b = keyNumbers(nowMain);
  const ca = curveCounts(thenMain as ResolvedEntry[]);
  const cb = curveCounts(nowMain as ResolvedEntry[]);
  const max = Math.max(1, ...ca, ...cb);
  const row = (name: string, x: string, y: string) => (
    <tr key={name} className="border-t border-line">
      <td className="py-1.5 pr-4 text-muted">{name}</td>
      <td className="py-1.5 pr-4 tabular-nums">{x}</td>
      <td className={`py-1.5 tabular-nums ${x !== y ? 'font-semibold' : ''}`}>{y}</td>
    </tr>
  );
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
      <div className="mt-3 flex flex-col gap-4 rounded-2xl bg-ink p-4">
        <div className="flex flex-wrap gap-6">
          <Curve title={label} counts={ca} max={max} />
          <Curve title="Now" counts={cb} max={max} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full max-w-md border-collapse text-sm">
            <thead>
              <tr className="text-left text-[12px] text-muted">
                <th className="pb-1 font-normal" />
                <th className="pb-1 font-normal">Then</th>
                <th className="pb-1 font-normal">Now</th>
              </tr>
            </thead>
            <tbody>
              {row('Keepable 7s', pct(a.keepable), pct(b.keepable))}
              {row('Avg. mana value', a.avgMv.toFixed(2), b.avgMv.toFixed(2))}
              {row('Lands', String(a.lands), String(b.lands))}
              {row('Main deck', String(a.size), String(b.size))}
            </tbody>
          </table>
        </div>
        <div>
          <div className="mb-2 text-[13px] text-muted">Changed since then</div>
          {toNow.length ? <ChangeList changes={toNow} swaps={[]} /> : <p className="m-0 text-sm text-soft">Nothing. The deck is the same as it was.</p>}
        </div>
        {back.length > 0 && (
          <div>
            <Button variant="outline" onClick={() => onRestore(back)}>
              Restore this version as a draft
            </Button>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export function History({ deck }: { deck: Deck }) {
  const editor = useEditor();
  const revisions = deck.history ?? [];
  const [all, setAll] = useState(false);
  const [comparing, setComparing] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const played = useMemo(() => byVersion(deck.history ?? [], deck.matches ?? []), [deck.history, deck.matches]);
  const indexed = revisions.map((r, i) => ({ r, i })).reverse();
  const shown = all ? indexed : indexed.slice(0, SHOWN);

  // Compare needs a stable object, or every render would re-resolve its cards.
  const compareIndex = revisions.findIndex((r) => r.id === comparing);
  const thenLists = useMemo(() => (compareIndex >= 0 ? listsAt(deck, revisions, compareIndex) : null), [deck, revisions, compareIndex]);

  const loadDraft = (id: string, changes: CardChange[], fresh = false) => {
    // Restoring a whole version starts from the saved deck; undoing one change stacks on the current draft.
    if (fresh) editor.discard();
    editor.dispatch({ type: 'apply', changes });
    setLoaded(id);
    setTimeout(() => setLoaded((x) => (x === id ? null : x)), 2500);
  };

  return (
    <Panel title="History" action={<span className="text-[13px] text-muted">{`${revisions.length} ${revisions.length === 1 ? 'entry' : 'entries'}`}</span>} className="flex-[2_1_520px]">
      {revisions.length === 0 ? (
        <p className="m-0 text-soft">No changes recorded yet. Saved edits to the list show up here.</p>
      ) : (
        <ol className="m-0 list-none p-0">
          {shown.map(({ r, i }) => {
            const prevCurve = revisions[i - 1]?.stats?.curve;
            return (
              <li key={r.id} className="relative border-l border-line pb-6 pl-5 last:pb-0">
                <span aria-hidden="true" className="absolute -left-[5px] top-1.5 size-[9px] rounded-full" style={{ background: 'var(--deck-accent)' }} />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <time dateTime={new Date(r.at).toISOString()} className="text-[13px] text-muted">
                    {dateFormat.format(r.at)}
                  </time>
                  {r.note && <span className="text-[15px]">{r.note}</span>}
                  {r.stats && (
                    <span className="flex items-center gap-2 text-[12px] text-muted" title="Mana curve after this change (dashed: before)">
                      <Spark curve={r.stats.curve} compare={prevCurve} />
                      {`keep ${pct(r.stats.keepable)} · MV ${r.stats.avgMv.toFixed(2)}`}
                    </span>
                  )}
                </div>
                {r.changes.length > 0 && (
                  <div className="mt-2">
                    <ChangeList changes={r.changes} swaps={r.swaps ?? []} />
                  </div>
                )}
                {played.has(r.id) && <VersionRecord matches={played.get(r.id)!} />}
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {r.changes.length > 0 && (
                    <Button variant="ghost" className="-ml-3 min-h-9 text-sm" onClick={() => loadDraft(r.id, r.changes.map((c) => ({ ...c, delta: -c.delta })))}>
                      Undo this change
                    </Button>
                  )}
                  <Button variant="ghost" className={`min-h-9 text-sm ${r.changes.length ? '' : '-ml-3'}`} aria-expanded={comparing === r.id} onClick={() => setComparing((c) => (c === r.id ? null : r.id))}>
                    {comparing === r.id ? 'Hide comparison' : 'Compare with now'}
                  </Button>
                  {loaded === r.id && <span className="text-sm text-plus">Loaded as unsaved changes. Review them in the bar below.</span>}
                </div>
                <AnimatePresence>
                  {comparing === r.id && thenLists && (
                    <Compare deck={deck} then={thenLists} label={`After ${dateFormat.format(r.at)}`} onRestore={(changes) => loadDraft(r.id, changes, true)} />
                  )}
                </AnimatePresence>
              </li>
            );
          })}
        </ol>
      )}
      {revisions.length > SHOWN && (
        <Button variant="ghost" className="-ml-3 mt-3" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${revisions.length}`}
        </Button>
      )}
    </Panel>
  );
}
