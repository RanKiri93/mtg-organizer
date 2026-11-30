// Start a deck from an idea rather than a list: name, format, concept,
// colours and budget. Creates an empty deck marked as being built and opens it.
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { FORMATS, type Format } from '../data/db';
import { createDeck } from '../data/repo';
import { Button, Panel, fieldClass } from '../components/ui';

const COLORS = [
  { c: 'W', name: 'White' },
  { c: 'U', name: 'Blue' },
  { c: 'B', name: 'Black' },
  { c: 'R', name: 'Red' },
  { c: 'G', name: 'Green' },
];

const label = 'mb-1.5 block text-[13px] text-muted';

/** A positive dollar amount, or undefined for empty or nonsense input. */
const dollars = (s: string) => {
  const n = Number(s.replace(/[$,\s]/g, ''));
  return s.trim() && Number.isFinite(n) && n > 0 ? n : undefined;
};

export function BuildStart() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [format, setFormat] = useState<Format>('pioneer');
  const [concept, setConcept] = useState('');
  const [colors, setColors] = useState<string[]>([]);
  const [total, setTotal] = useState('');
  const [perCard, setPerCard] = useState('');
  const [ownedFree, setOwnedFree] = useState(true);
  const [saving, setSaving] = useState(false);

  const toggle = (c: string) => setColors((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c].sort((a, b) => 'WUBRG'.indexOf(a) - 'WUBRG'.indexOf(b))));

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const id = await createDeck({
        name: name.trim() || 'Untitled deck',
        format,
        main: [],
        side: [],
        status: 'building',
        brief: { concept: concept.trim(), colors, budgetTotal: dollars(total), budgetPerCard: dollars(perCard), ownedFree },
        history: [{ id: crypto.randomUUID(), at: Date.now(), note: 'Started building', changes: [] }],
      });
      navigate(`/decks/${id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={start} className="flex max-w-[760px] flex-col gap-4">
      <div className="mt-2">
        <h1 className="m-0 font-display text-[clamp(36px,6vw,64px)] font-extrabold leading-none tracking-tight">Build a deck</h1>
        <p className="m-0 mt-3 text-soft">Start from an idea. You'll fill the deck in afterwards, by searching for cards or with the AI's suggestions.</p>
      </div>

      <Panel title="The idea">
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <label className="block">
              <span className={label}>Name</span>
              <input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Copy Cat Izzet" autoFocus />
            </label>
            <label className="block">
              <span className={label}>Format</span>
              <select className={fieldClass} value={format} onChange={(e) => setFormat(e.target.value as Format)}>
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f[0].toUpperCase() + f.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className={label}>Concept</span>
            <textarea
              className={`${fieldClass} min-h-[110px] leading-relaxed`}
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              placeholder="Cheap spells that copy themselves, with prowess creatures. Fun at FNM, not tier 1."
            />
          </label>
          <fieldset className="m-0 border-0 p-0">
            <legend className={label}>Colours (leave them all off if you haven't decided)</legend>
            <div className="flex flex-wrap gap-2.5">
              {COLORS.map(({ c, name: n }) => {
                const on = colors.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={on}
                    title={n}
                    onClick={() => toggle(c)}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[14px] transition-colors ${on ? 'border-bone bg-raised text-bone' : 'border-line bg-transparent text-muted hover:bg-raised'}`}
                  >
                    <span className={`size-4 rounded-full ${on ? '' : 'opacity-40'}`} style={{ background: `var(--color-mana-${c.toLowerCase()})` }} />
                    {n}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </div>
      </Panel>

      <Panel title="Budget">
        <div className="flex flex-col gap-4">
          <p className="m-0 text-sm text-soft">Both are optional. Prices are Scryfall's dollar prices.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={label}>Whole deck, at most</span>
              <input className={fieldClass} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="$80" />
            </label>
            <label className="block">
              <span className={label}>Any one card, at most</span>
              <input className={fieldClass} inputMode="decimal" value={perCard} onChange={(e) => setPerCard(e.target.value)} placeholder="$5" />
            </label>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 text-[15px]">
            <input type="checkbox" className="size-4 accent-[var(--color-bone)]" checked={ownedFree} onChange={(e) => setOwnedFree(e.target.checked)} />
            Cards I already own don't count toward the budget
          </label>
        </div>
      </Panel>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={saving}>
          {saving ? 'Starting…' : 'Start building'}
        </Button>
        <Button variant="ghost" onClick={() => navigate(-1)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
