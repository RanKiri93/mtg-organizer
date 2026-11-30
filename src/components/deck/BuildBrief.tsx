// The brief of a deck being built from scratch, shown at the top of its page:
// the concept, colours and budget, what the deck costs so far, its slots, and
// a way to call it finished.
import { useState } from 'react';
import type { Deck } from '../../data/db';
import type { ResolvedEntry } from '../../lib/stats';
import { deckCost } from '../../lib/buildPlan';
import { Button, Panel } from '../ui';
import { BuildSlots } from './BuildSlots';
import { BuildFinish } from './BuildFinish';

const COLOR_NAMES: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const usd = (n: number) => `$${n.toFixed(2)}`;

export function BuildBrief({ deck, main, side, owned, dirty }: { deck: Deck; main: ResolvedEntry[]; side: ResolvedEntry[]; owned?: Map<string, number>; dirty: boolean }) {
  const [finishing, setFinishing] = useState(false);
  const brief = deck.brief;
  if (!brief || deck.status !== 'building') return null;
  const mainCount = main.reduce((n, e) => n + e.quantity, 0);
  const { cost, unpriced } = deckCost([...main, ...side], owned, brief.ownedFree);
  const over = brief.budgetTotal !== undefined && cost > brief.budgetTotal;
  const share = brief.budgetTotal ? Math.min(1, cost / brief.budgetTotal) : 0;

  return (
    <Panel
      title="Building this deck"
      action={
        !finishing && (
          <Button variant="outline" onClick={() => setFinishing(true)}>
            Finish…
          </Button>
        )
      }
    >
      <div className="grid gap-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-3">
          {brief.concept ? <p className="m-0 whitespace-pre-line text-[15px] leading-relaxed text-soft">{brief.concept}</p> : <p className="m-0 text-muted">No concept written down.</p>}
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            {brief.colors.length ? (
              brief.colors.map((c) => (
                <span key={c} className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-soft">
                  <span className="size-3 rounded-full" style={{ background: `var(--color-mana-${c.toLowerCase()})` }} />
                  {COLOR_NAMES[c] ?? c}
                </span>
              ))
            ) : (
              <span>Colours not decided</span>
            )}
            <span className="rounded-full border border-line px-2.5 py-1 text-soft">{`${mainCount} / 60 cards`}</span>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3 text-[15px]">
            <span className="text-muted">{brief.ownedFree ? 'Cost of cards to buy' : 'Cost'}</span>
            <span className={`whitespace-nowrap font-semibold tabular-nums ${over ? 'text-minus' : ''}`}>
              {usd(cost)}
              {brief.budgetTotal !== undefined && <span className="font-normal text-muted">{` of ${usd(brief.budgetTotal)}`}</span>}
            </span>
          </div>
          {brief.budgetTotal !== undefined && (
            <div className="h-2.5 overflow-hidden rounded-full bg-raised" role="meter" aria-valuemin={0} aria-valuemax={brief.budgetTotal} aria-valuenow={cost} aria-label="Budget used">
              <div className={`h-full rounded-full ${over ? 'bg-minus' : 'bg-plus'}`} style={{ width: `${share * 100}%` }} />
            </div>
          )}
          {brief.budgetPerCard !== undefined && <p className="m-0 text-[13px] text-muted">{`At most ${usd(brief.budgetPerCard)} for any one card`}</p>}
          {unpriced > 0 && <p className="m-0 text-[13px] text-muted">{`${unpriced} card${unpriced === 1 ? ' has' : 's have'} no price on Scryfall`}</p>}
          {brief.budgetTotal === undefined && brief.budgetPerCard === undefined && <p className="m-0 text-[13px] text-muted">No budget set.</p>}
        </div>
      </div>
      {finishing ? (
        <BuildFinish deck={deck} brief={brief} main={main} side={side} owned={owned} dirty={dirty} onCancel={() => setFinishing(false)} />
      ) : (
        <BuildSlots deck={deck} brief={brief} main={main} />
      )}
    </Panel>
  );
}
