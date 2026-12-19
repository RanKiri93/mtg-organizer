import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useDeck, useResolvedEntries } from '../data/repo';
import { loadPlayerDetails, savePlayerDetails, sheetDate, type PlayerDetails } from '../lib/registration';
import { isLand, type ResolvedEntry } from '../lib/stats';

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

/** A tournament-style registration sheet, laid out for printing on white paper. */
export function RegistrationSheet() {
  const { id } = useParams();
  const deck = useDeck(id);
  const main = useResolvedEntries(deck?.main ?? undefined).entries;
  const side = useResolvedEntries(deck?.side ?? undefined).entries;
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
