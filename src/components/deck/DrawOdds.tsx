// The odds of drawing what you're looking for: a card, any of several cards,
// or a combination ("a one-drop and three lands"), by a turn.
import { useMemo, useState } from 'react';
import { ANY_LAND, MAX_GROUPS, MAX_NEED, comboOdds, copiesOf, loadOdds, storeOdds, type OddsGroup } from '../../lib/odds';
import { atLeast, cardsSeenByTurn, countWhere, deckSize, isLand, type ResolvedEntry } from '../../lib/stats';
import { pct } from '../ui';

const TURNS = [1, 2, 3, 4, 5, 6, 7];
const select = 'min-h-10 max-w-full cursor-pointer truncate rounded-full border border-line bg-ink px-3.5 text-sm text-bone';
const label = (pick: string) => (pick === ANY_LAND ? 'Any land' : pick);

/** Whole percents, but never "0%" for something possible or "100%" for something that can fail. */
const odds = (p: number) => (p > 0 && p < 0.005 ? '<1%' : p < 1 - 1e-9 && p >= 0.995 ? '>99%' : pct(p));

function Group({ group, index, entries, removable, onChange, onRemove }: { group: OddsGroup; index: number; entries: ResolvedEntry[]; removable: boolean; onChange: (g: OddsGroup) => void; onRemove: () => void }) {
  const known = entries.filter((e) => e.card && !group.cards.includes(e.name)).sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name));
  const spells = known.filter((e) => !isLand(e.card));
  const lands = known.filter((e) => isLand(e.card));
  const option = (e: ResolvedEntry) => <option key={e.name} value={e.name}>{`${e.quantity}× ${e.name}`}</option>;
  const remove = (pick: string) => {
    const cards = group.cards.filter((c) => c !== pick);
    if (!cards.length && removable) onRemove();
    else onChange({ ...group, cards });
  };
  return (
    <div role="group" aria-label={`Cards to find, part ${index + 1}`} className="flex flex-wrap items-center gap-2">
      <select aria-label="How many to find" className={select} value={group.need} onChange={(e) => onChange({ ...group, need: Number(e.target.value) })}>
        {Array.from({ length: MAX_NEED }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>{`At least ${n}`}</option>
        ))}
      </select>
      <span className="text-[13px] text-muted">of</span>
      {group.cards.map((pick) => {
        const copies = copiesOf(entries, pick);
        return (
          <span key={pick} className={`inline-flex min-h-10 max-w-full items-center rounded-full bg-raised pl-3.5 text-sm ${copies ? '' : 'text-warn'}`} title={copies ? undefined : 'Not in this deck right now'}>
            <span className="min-w-0 truncate">{`${copies}× ${label(pick)}`}</span>
            <button type="button" aria-label={`Remove ${label(pick)}`} className="size-10 shrink-0 cursor-pointer rounded-full border-0 bg-transparent text-soft hover:text-bone" onClick={() => remove(pick)}>
              ×
            </button>
          </span>
        );
      })}
      <select aria-label="Add a card that also counts" className={`${select} w-44 border-dashed text-soft`} value="" onChange={(e) => e.target.value && onChange({ ...group, cards: [...group.cards, e.target.value] })}>
        <option value="">{group.cards.length ? 'or another…' : 'Choose a card…'}</option>
        {!group.cards.includes(ANY_LAND) && <option value={ANY_LAND}>{`${copiesOf(entries, ANY_LAND)}× Any land`}</option>}
        {spells.length > 0 && <optgroup label="Spells">{spells.map(option)}</optgroup>}
        {lands.length > 0 && <optgroup label="Lands">{lands.map(option)}</optgroup>}
      </select>
      {removable && !group.cards.length && (
        <button type="button" className="min-h-10 cursor-pointer border-0 bg-transparent px-2 text-[13px] text-soft hover:text-bone" onClick={onRemove}>
          Remove
        </button>
      )}
    </div>
  );
}

export function DrawOdds({ deckId, entries, onPlay }: { deckId: string; entries: ResolvedEntry[]; onPlay: boolean }) {
  const [chosen, setChosen] = useState(() => loadOdds(deckId));
  const [turn, setTurn] = useState(3);

  // Until something is chosen: the card there are most copies of among those worth waiting for.
  const start = useMemo(() => {
    const spells = entries.filter((e) => e.card && !isLand(e.card)).sort((a, b) => b.quantity - a.quantity);
    return (spells.find((e) => e.card!.cmc >= 3) ?? spells[0])?.name;
  }, [entries]);
  const groups = useMemo<OddsGroup[]>(() => chosen ?? [{ cards: start ? [start] : [], need: 1 }], [chosen, start]);
  const change = (next: OddsGroup[]) => {
    setChosen(next);
    storeOdds(deckId, next);
  };

  const seen = cardsSeenByTurn(turn, onPlay);
  const asked = useMemo(() => groups.filter((g) => g.cards.length), [groups]);
  const found = useMemo(() => (asked.length ? { opening: comboOdds(entries, asked, 7), byTurn: comboOdds(entries, asked, seen) } : undefined), [entries, asked, seen]);

  const N = deckSize(entries);
  if (N < 8 || !entries.some((e) => e.card)) return null;

  const [only] = asked;
  const what = asked.length > 1 ? 'All of that' : only?.cards.length === 1 && only.need === 1 ? label(only.cards[0]) : `At least ${only?.need}`;
  const figures = [
    ...(found ? [{ value: found.opening, label: `${what} in your 7` }, { value: found.byTurn, label: `${what} by turn ${turn}` }] : []),
    { value: atLeast(N, countWhere(entries, (e) => isLand(e.card)), seen, turn), label: `${turn} land${turn === 1 ? '' : 's'} by turn ${turn}` },
  ];

  return (
    <section aria-label="Draw odds" className="mt-5 border-t border-line pt-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[15px] font-semibold">Odds of drawing</h3>
        <select aria-label="By turn" className={select} value={turn} onChange={(e) => setTurn(Number(e.target.value))}>
          {TURNS.map((t) => (
            <option key={t} value={t}>{`By turn ${t}`}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        {groups.map((g, i) => (
          <div key={i} className="flex flex-col gap-2">
            {i > 0 && <span className="text-[13px] font-semibold text-soft">and</span>}
            <Group group={g} index={i} entries={entries} removable={groups.length > 1} onChange={(next) => change(groups.map((x, j) => (j === i ? next : x)))} onRemove={() => change(groups.filter((_, j) => j !== i))} />
          </div>
        ))}
        {groups.length < MAX_GROUPS && asked.length === groups.length && (
          <button type="button" className="min-h-10 cursor-pointer self-start rounded-full border-0 bg-transparent px-0 text-sm font-semibold text-soft hover:text-bone" onClick={() => change([...groups, { cards: [], need: 1 }])}>
            + And something else
          </button>
        )}
      </div>
      <div role="status" className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {figures.map((f) => (
          <div key={f.label} className="border-t border-line pt-2.5">
            <div className="text-[22px] font-semibold">{odds(f.value)}</div>
            <div className="text-[13px] text-muted">{f.label}</div>
          </div>
        ))}
      </div>
      <p className="m-0 mt-3 text-[12px] text-muted">Counts one card drawn each turn. Mulligans, extra draws and searching your library aren't included.</p>
    </section>
  );
}
