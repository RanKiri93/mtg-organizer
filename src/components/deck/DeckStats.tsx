import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { ResolvedEntry } from '../../lib/stats';
import { COLORS, TYPE_PLURAL, colorPips, countWhere, keyNumbers, manaCurve, typeCounts } from '../../lib/stats';
import { landAdvice, landCount } from '../../lib/landCount';
import { Panel } from '../ui';
import { COLOR_NAMES, COLOR_VARS } from './palette';

/** Small "+1.1" that appears beside a number while a change is being previewed. */
function Delta({ value, digits = 0, better = 'up', scale = 1 }: { value: number; digits?: number; better?: 'up' | 'down' | 'none'; scale?: number }) {
  const shown = (value * scale).toFixed(digits);
  const zero = Number(shown) === 0;
  const good = better === 'none' ? undefined : (value > 0) === (better === 'up');
  return (
    <AnimatePresence>
      {!zero && (
        <motion.span
          key="d"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ duration: 0.15 }}
          className={`ml-2 align-middle font-sans text-base font-semibold ${good === undefined ? 'text-soft' : good ? 'text-plus' : 'text-minus'}`}
        >
          {`${value > 0 ? '+' : '−'}${Math.abs(Number(shown)).toFixed(digits)}`}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

function Tile({ label, value, sub, delta }: { label: string; value: ReactNode; sub?: ReactNode; delta?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-panel)] bg-panel p-5">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="font-display text-[34px] font-extrabold leading-tight tracking-tight sm:text-[44px]">
        {value}
        {delta}
      </div>
      {sub && <div className="text-[13px] text-muted">{sub}</div>}
    </div>
  );
}

export function KeyStats({ entries, preview, format }: { entries: ResolvedEntry[]; preview?: ResolvedEntry[]; format?: string }) {
  const now = keyNumbers(entries);
  const count = landCount(preview ?? entries, format);
  const advice = landAdvice(count);
  const next = preview ? keyNumbers(preview) : now;
  const basics = countWhere(entries, (e) => !!e.card?.typeLine.includes('Basic'));
  const pips = colorPips(entries);
  const pipTotal = COLORS.reduce((n, c) => n + pips[c], 0);
  const used = COLORS.filter((c) => pips[c] > 0);

  return (
    <section aria-label="Key stats" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <Tile label="Avg. mana value" value={now.avgMv.toFixed(2)} sub="non-land cards" delta={<Delta value={next.avgMv - now.avgMv} digits={2} better="none" />} />
      <Tile
        label="Lands"
        value={now.lands}
        sub={
          <>
            {`${now.lands - basics} nonbasic · ${basics} basic`}
            {count && (
              <span className={`block ${advice ? 'font-semibold text-warn' : ''}`} title={`Frank Karsten's land count for this curve is about ${count.target.toFixed(1)}. Details under Mana base.`}>
                {advice ?? `Typical for this curve: ${count.low}–${count.high}`}
              </span>
            )}
          </>
        }
        delta={<Delta value={next.lands - now.lands} better="none" />}
      />
      <div className="rounded-[var(--radius-panel)] bg-panel p-5">
        <div className="text-[13px] text-muted">Color pips</div>
        <div className="mb-3 mt-[18px] flex h-3 overflow-hidden rounded-md bg-raised">
          {used.map((c) => (
            <motion.div key={c} initial={{ width: 0 }} animate={{ width: `${(pips[c] / pipTotal) * 100}%` }} transition={{ duration: 0.8, ease: 'easeOut' }} style={{ background: COLOR_VARS[c] }} />
          ))}
        </div>
        <div className="flex flex-wrap justify-between gap-x-3 text-[13px]">
          {used.length ? used.map((c) => <span key={c}>{`${COLOR_NAMES[c]} ${pips[c]}`}</span>) : <span className="text-muted">Colorless</span>}
        </div>
      </div>
      <Tile
        label="Keepable 7s"
        value={`${Math.round(now.keepable * 100)}%`}
        sub={
          <>
            2–5 lands in opening hand
            <span className="block" title="7 or more lands in your first 12 cards (turn 6 on the play), leaving five spells or fewer">
              {`Flood risk ${Math.round(next.flood * 100)}%`}
              {Math.round(next.flood * 100) !== Math.round(now.flood * 100) && <span className={next.flood < now.flood ? 'text-plus' : 'text-minus'}>{` (was ${Math.round(now.flood * 100)}%)`}</span>}
            </span>
          </>
        }
        delta={<Delta value={next.keepable - now.keepable} digits={1} scale={100} />}
      />
    </section>
  );
}

export function CurvePanel({ entries, preview }: { entries: ResolvedEntry[]; preview?: ResolvedEntry[] }) {
  const curve = manaCurve(entries);
  const ghost = preview ? manaCurve(preview) : curve;
  const labels = ghost.length > curve.length ? ghost : curve;
  const count = (c: typeof curve, label: string) => c.find((b) => b.label === label)?.count ?? 0;
  const max = Math.max(1, ...labels.map((b) => Math.max(count(curve, b.label), count(ghost, b.label))));
  const types = typeCounts(entries).filter((t) => t.type !== 'Land');
  const px = (n: number) => (n / max) * 130;

  return (
    <Panel title="Mana curve" className="flex-[1_1_380px]">
      <div className="flex h-[180px] items-end gap-3" role="img" aria-label={curve.map((b) => `${b.count} at ${b.label}`).join(', ')}>
        {labels.map((b, i) => {
          const n = count(curve, b.label);
          const g = count(ghost, b.label);
          return (
            <div key={b.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5" aria-hidden="true">
              <span className="text-[13px] font-semibold">
                {n}
                {g !== n && <span className={g > n ? 'text-plus' : 'text-minus'}>{` → ${g}`}</span>}
              </span>
              <div className="relative w-full">
                <motion.div
                  className="w-full rounded-t-lg rounded-b-[3px] bg-[var(--deck-accent-soft)]"
                  initial={{ height: 0 }}
                  animate={{ height: px(n) }}
                  transition={{ delay: i * 0.05, duration: 0.6, ease: 'easeOut' }}
                />
                {/* Dashed outline: the bar's height with the hovered change applied. */}
                {g !== n && (
                  <span
                    className={`absolute inset-x-0 bottom-0 rounded-t-lg border-2 border-dashed ${g > n ? 'border-plus' : 'border-minus bg-ink/40'}`}
                    style={{ height: Math.max(4, px(g)) }}
                  />
                )}
              </div>
              <span className="text-[13px] text-muted">{b.label}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2 text-[13px] text-soft">
        {types.map((t) => (
          <span key={t.type}>{`${TYPE_PLURAL[t.type] ?? t.type} ${t.count}`}</span>
        ))}
      </div>
    </Panel>
  );
}

