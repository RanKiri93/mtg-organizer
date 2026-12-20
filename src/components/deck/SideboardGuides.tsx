import { useState } from 'react';
import { Link } from 'react-router';
import type { Deck, SideboardGuide } from '../../data/db';
import { updateDeck } from '../../data/repo';
import type { DeckEntry } from '../../lib/parseDeck';
import { Button, Panel, fieldClass } from '../ui';
import { against, formatRecord, record } from '../../lib/matches';
import { fixGuide, playableGuides, staleLines } from '../../lib/guides';

const sum = (es: DeckEntry[]) => es.reduce((n, e) => n + e.quantity, 0);

export function Swaps({ kind, entries }: { kind: 'in' | 'out'; entries: DeckEntry[] }) {
  const isIn = kind === 'in';
  return (
    <div>
      <div className={`mb-2 text-[13px] font-semibold ${isIn ? 'text-plus' : 'text-minus'}`}>{`${isIn ? 'IN' : 'OUT'} · ${sum(entries)}`}</div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {entries.map((e) => (
          <li key={e.name} className={`flex justify-between rounded-[10px] px-3 py-2.5 ${isIn ? 'bg-plus-bg' : 'bg-minus-bg'}`}>
            <span>{e.name}</span>
            <span>{`${isIn ? '+' : '−'}${e.quantity}`}</span>
          </li>
        ))}
        {!entries.length && <li className="text-sm text-muted">Nothing</li>}
      </ul>
    </div>
  );
}

/** Quantity pickers for each card in a pool (sideboard for IN, main deck for OUT). */
function SwapPicker({ label, pool, value, onChange }: { label: string; pool: DeckEntry[]; value: DeckEntry[]; onChange: (v: DeckEntry[]) => void }) {
  const qty = (name: string) => value.find((e) => e.name === name)?.quantity ?? 0;
  const set = (name: string, q: number) => onChange([...value.filter((e) => e.name !== name), ...(q > 0 ? [{ name, quantity: q }] : [])].sort((a, b) => a.name.localeCompare(b.name)));
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-2 text-[13px] text-muted">{label}</legend>
      <div className="flex max-h-72 flex-col gap-1 overflow-auto pr-1">
        {pool.map((e) => (
          <label key={e.name} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-raised">
            <span className="truncate">{e.name}</span>
            <select className="min-h-9 rounded-lg border border-line bg-ink px-2 text-bone" value={qty(e.name)} onChange={(ev) => set(e.name, Number(ev.target.value))} aria-label={`${label}: ${e.name}`}>
              {Array.from({ length: e.quantity + 1 }, (_, i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function GuideForm({ deck, guide, onDone }: { deck: Deck; guide?: SideboardGuide; onDone: (id?: string) => void }) {
  const [opponent, setOpponent] = useState(guide?.opponent ?? '');
  const [ins, setIns] = useState(guide?.in ?? []);
  const [outs, setOuts] = useState(guide?.out ?? []);
  const [notes, setNotes] = useState(guide?.notes ?? '');
  const balanced = sum(ins) === sum(outs);

  const save = async () => {
    const next: SideboardGuide = { id: guide?.id ?? crypto.randomUUID(), opponent: opponent.trim() || 'Unnamed matchup', in: ins, out: outs, notes: notes.trim() };
    const guides = guide ? deck.sideboardGuides.map((g) => (g.id === guide.id ? next : g)) : [...deck.sideboardGuides, next];
    await updateDeck(deck.id, { sideboardGuides: guides });
    onDone(next.id);
  };
  const remove = async () => {
    await updateDeck(deck.id, { sideboardGuides: deck.sideboardGuides.filter((g) => g.id !== guide!.id) });
    onDone();
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Opponent deck</span>
        <input className={fieldClass} value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="Living End" />
      </label>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
        <SwapPicker label="Bring in" pool={deck.side} value={ins} onChange={setIns} />
        <SwapPicker label="Take out" pool={deck.main} value={outs} onChange={setOuts} />
      </div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Notes</span>
        <textarea className={`${fieldClass} min-h-24`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What changes in this matchup?" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={save}>Save matchup</Button>
        <Button variant="ghost" onClick={() => onDone(guide?.id)}>
          Cancel
        </Button>
        {guide && (
          <Button variant="ghost" className="text-minus" onClick={remove}>
            Delete
          </Button>
        )}
        {!balanced && <span className="text-sm text-minus">{`In ${sum(ins)} ≠ out ${sum(outs)}`}</span>}
      </div>
    </div>
  );
}

/** The deck changed under this plan: list the lines that no longer add up and offer to clamp them. */
function StaleWarning({ deck, guide }: { deck: Deck; guide: SideboardGuide }) {
  const stale = staleLines(guide, deck.main, deck.side);
  if (!stale.length) return null;
  const fix = () => updateDeck(deck.id, { sideboardGuides: deck.sideboardGuides.map((g) => (g.id === guide.id ? fixGuide(g, deck.main, deck.side) : g)) });
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
      <ul className="m-0 list-none p-0">
        {stale.map((l) => (
          <li key={`${l.kind}-${l.name}`}>
            {`${l.kind === 'in' ? 'Brings in' : 'Takes out'} ${l.wanted} ${l.name}, but the ${l.kind === 'in' ? 'sideboard' : 'main deck'} has ${l.available}.`}
          </li>
        ))}
      </ul>
      <button type="button" onClick={fix} className="min-h-9 cursor-pointer rounded-full border-0 bg-warn px-4 font-semibold text-ink">
        Fix plan
      </button>
    </div>
  );
}

export function SideboardGuides({ deck }: { deck: Deck }) {
  const guides = deck.sideboardGuides;
  const [activeId, setActiveId] = useState<string | undefined>(guides[0]?.id);
  const [editing, setEditing] = useState<'new' | 'current' | null>(null);
  const active = guides.find((g) => g.id === activeId) ?? guides[0];

  const played = active ? against(deck.matches ?? [], active.opponent) : [];

  const tabs = (
    <div role="tablist" aria-label="Matchup" className="flex flex-wrap gap-1.5">
      {guides.map((g) => {
        const selected = g.id === active?.id && editing !== 'new';
        return (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => {
              setActiveId(g.id);
              setEditing(null);
            }}
            className={`min-h-11 cursor-pointer rounded-full px-4 text-sm ${selected ? 'border-0 bg-bone font-semibold text-ink' : 'border border-line bg-transparent text-soft hover:bg-raised'}`}
          >
            {`vs ${g.opponent}`}
            {staleLines(g, deck.main, deck.side).length > 0 && <span className="ml-2 inline-block size-2 rounded-full bg-warn align-middle" aria-label="needs updating" />}
          </button>
        );
      })}
      <button type="button" onClick={() => setEditing('new')} className="min-h-11 cursor-pointer rounded-full border border-line bg-transparent px-4 text-sm text-soft hover:bg-raised">
        + Matchup
      </button>
    </div>
  );

  const finish = (id?: string) => {
    setEditing(null);
    if (id) setActiveId(id);
  };

  return (
    <Panel title="Sideboard guide" action={tabs} className="flex-[1_1_520px]">
      {editing ? (
        <GuideForm key={editing === 'new' ? 'new' : active?.id} deck={deck} guide={editing === 'current' ? active : undefined} onDone={finish} />
      ) : active ? (
        <div role="tabpanel">
          <StaleWarning deck={deck} guide={active} />
          {played.length > 0 && <p className="m-0 mb-3 text-[13px] text-muted">{`Your record in this matchup: ${formatRecord(record(played))}`}</p>}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
            <Swaps kind="in" entries={active.in} />
            <Swaps kind="out" entries={active.out} />
          </div>
          {active.notes && <p className="mb-0 mt-4 whitespace-pre-line text-sm text-soft">{active.notes}</p>}
          <div className="-ml-3 mt-3 flex flex-wrap">
            <Button variant="ghost" onClick={() => setEditing('current')}>
              Edit matchup
            </Button>
            {playableGuides([active]).length > 0 && (
              <Link to={`/decks/${deck.id}/playtest?plan=${active.id}`} className="inline-flex min-h-11 items-center rounded-full px-5 text-[15px] font-semibold text-soft no-underline hover:bg-raised">
                Playtest sideboarded
              </Link>
            )}
            <Link to={`/decks/${deck.id}/sideboard`} className="inline-flex min-h-11 items-center rounded-full px-5 text-[15px] font-semibold text-soft no-underline hover:bg-raised">
              One-page sheet
            </Link>
          </div>
        </div>
      ) : (
        <p className="m-0 text-soft">{deck.side.length ? 'No matchups yet. Add one to plan your swaps.' : 'Add a sideboard to the decklist to plan swaps.'}</p>
      )}
    </Panel>
  );
}
