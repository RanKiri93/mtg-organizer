import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Deck } from '../data/db';
import { useCachedEntries, useDeck, useFreshDeckCards } from '../data/repo';
import { legalityCheckedAt, tournamentProblems } from '../lib/legality';
import { loadPlayerDetails, savePlayerDetails, sheetDate, type PlayerDetails } from '../lib/registration';
import { isLand, type ResolvedEntry } from '../lib/stats';

/** Older card data than this can miss a ban, so the answer comes with a caution. */
const RECENT_MS = 2 * 24 * 60 * 60 * 1000;

const sum = (es: { quantity: number }[]) => es.reduce((n, e) => n + e.quantity, 0);

function Column({ title, entries }: { title: string; entries: ResolvedEntry[] }) {
  return (
    <section className="min-w-0 flex-1 break-inside-avoid">
      <h2 className="m-0 mb-2 border-b-2 border-black pb-1 text-base font-bold">{`${title} (${sum(entries)})`}</h2>
      <table className="w-full border-collapse text-[13px]">
        <tbody>
          {entries.map((e) => (
            <tr key={e.name} className="border-b border-neutral-300">
              <td className="w-8 py-1 pr-2 text-right tabular-nums">{e.quantity}</td>
              <td className="py-1">{e.name}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** A line to write on: typed text prints as if handwritten there, an empty one prints as a blank line. */
function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="flex items-end gap-2">
      <span className="font-semibold">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-none border-0 border-b border-black bg-transparent px-0.5 py-0 text-sm text-black placeholder:text-neutral-400 focus:bg-sky-50 focus:outline-none print:placeholder:text-transparent"
      />
    </label>
  );
}

/** On screen only: whether the deck can be handed in as it is, and how recent that answer is. */
function LegalityNote({ deck, main, side }: { deck: Deck; main: ResolvedEntry[]; side: ResolvedEntry[] }) {
  if (deck.status === 'building' || deck.format === 'other') return null;
  const issues = tournamentProblems(deck, main, side);
  const unknown = [...main, ...side].filter((e) => !e.card).map((e) => e.name);
  const checkedAt = legalityCheckedAt([...main, ...side]);
  const old = checkedAt !== undefined && Date.now() - checkedAt > RECENT_MS;
  const format = deck.format[0].toUpperCase() + deck.format.slice(1);
  return (
    <div role="status" className={`mx-auto mb-4 max-w-[800px] rounded-xl px-4 py-3 text-sm print:hidden ${issues.length ? 'bg-minus-bg text-minus' : unknown.length || old ? 'bg-warn-bg text-warn' : 'bg-plus-bg text-plus'}`}>
      {issues.length > 0 ? (
        <>
          <p className="m-0 font-semibold">This deck isn't legal as it stands:</p>
          <ul className="m-0 mt-1 pl-5">
            {issues.map((c) => (
              <li key={c.text}>{c.detail && c.detail !== 'format' ? `${c.text} (${c.detail})` : c.text}</li>
            ))}
          </ul>
        </>
      ) : (
        !unknown.length && <p className="m-0 font-semibold">{old ? `Legal in ${format} when last looked up` : `Legal in ${format}`}</p>
      )}
      {unknown.length > 0 && <p className="m-0">{`Couldn't check: ${unknown.join(', ')}`}</p>}
      {checkedAt !== undefined && <p className="m-0 mt-1 opacity-80">{`Card legality last looked up ${sheetDate(new Date(checkedAt))}.${old ? ' Connect to the internet to catch any newer bans.' : ''}`}</p>}
    </div>
  );
}

/** A tournament-style registration sheet, laid out for printing on white paper. */
export function RegistrationSheet() {
  const { id } = useParams();
  const deck = useDeck(id);
  useFreshDeckCards(useMemo(() => (deck ? [deck] : undefined), [deck]));
  const main = useCachedEntries(deck?.main);
  const side = useCachedEntries(deck?.side);
  const [player, setPlayer] = useState(loadPlayerDetails);
  const [date, setDate] = useState(() => sheetDate());
  const edit = (field: keyof PlayerDetails) => (value: string) => {
    const next = { ...player, [field]: value };
    setPlayer(next);
    savePlayerDetails(next);
  };
  if (!deck || !main || !side) return null;
  const byName = (a: ResolvedEntry, b: ResolvedEntry) => a.name.localeCompare(b.name);
  const spells = main.filter((e) => !isLand(e.card)).sort(byName);
  const lands = main.filter((e) => isLand(e.card)).sort(byName);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Link to={`/decks/${deck.id}`} className="text-soft">
          ← Back to deck
        </Link>
        <button type="button" onClick={() => window.print()} className="min-h-11 cursor-pointer rounded-full border-0 bg-bone px-5 font-semibold text-ink">
          Print
        </button>
        <span className="text-sm text-muted">Fill in the lines before printing. Your name, player ID and event are remembered on this device.</span>
      </div>
      <LegalityNote deck={deck} main={main} side={side} />
      <article className="mx-auto max-w-[800px] rounded-xl bg-white p-8 font-sans text-black print:max-w-none print:rounded-none print:p-0">
        <header className="mb-6 grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-8 gap-y-3 text-sm">
          <Field label="Name" value={player.name} onChange={edit('name')} placeholder="Your name" />
          <Field label="Player ID" value={player.playerId} onChange={edit('playerId')} placeholder="Optional" />
          <Field label="Event" value={player.event} onChange={edit('event')} placeholder="e.g. Friday Night Magic" />
          <Field label="Date" value={date} onChange={setDate} />
          <div className="flex items-end gap-2">
            <span className="font-semibold">Deck</span>
            <span className="flex-1 border-b border-black">{deck.name}</span>
          </div>
          <div className="flex items-end gap-2">
            <span className="font-semibold">Format</span>
            <span className="flex-1 border-b border-black">{deck.format[0].toUpperCase() + deck.format.slice(1)}</span>
          </div>
        </header>
        <div className="flex flex-wrap gap-8">
          <Column title="Main deck: spells" entries={spells} />
          <Column title="Main deck: lands" entries={lands} />
          <Column title="Sideboard" entries={[...side].sort(byName)} />
        </div>
        <footer className="mt-6 flex gap-8 text-sm font-semibold">
          <span>{`Total main deck: ${sum(main)}`}</span>
          <span>{`Total sideboard: ${sum(side)}`}</span>
        </footer>
      </article>
    </div>
  );
}
