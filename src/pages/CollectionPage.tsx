import { useMemo, useState } from 'react';
import { addToCollection, ensureCards, setOwned, useCollection } from '../data/repo';
import { parseDeck } from '../lib/parseDeck';
import { CardSearch } from '../components/CardSearch';
import { Button, Panel, fieldClass } from '../components/ui';

export function CollectionPage() {
  const rows = useCollection();
  const [bulk, setBulk] = useState('');
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState<string>();

  const shown = useMemo(() => rows?.filter((r) => r.key.includes(filter.trim().toLowerCase())) ?? [], [rows, filter]);
  const total = rows?.reduce((n, r) => n + r.quantity, 0) ?? 0;

  const importBulk = async () => {
    const { main, side } = parseDeck(bulk);
    const entries = [...main, ...side];
    if (!entries.length) return;
    setMessage('Checking names with Scryfall…');
    try {
      const notFound = await ensureCards(entries.map((e) => e.name));
      const bad = new Set(notFound.map((n) => n.toLowerCase()));
      const good = entries.filter((e) => !bad.has(e.name.toLowerCase()));
      await addToCollection(good);
      setBulk('');
      setMessage(`Added ${good.reduce((n, e) => n + e.quantity, 0)} cards.${notFound.length ? ` Skipped unknown names: ${notFound.join(', ')}` : ''}`);
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 font-display text-[clamp(44px,7vw,88px)] font-extrabold leading-[0.95] tracking-tight">Collection</h1>
        <span className="text-muted">{`${total} cards · ${rows?.length ?? 0} unique`}</span>
      </div>

      <div className="flex flex-wrap gap-4">
        <Panel title="Add cards" className="flex-[1_1_340px]">
          <div className="flex flex-col gap-4">
            <CardSearch label="Add one copy" onPick={(name) => addToCollection([{ name, quantity: 1 }])} />
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">Or paste a list ("4 Lightning Bolt" per line)</span>
              <textarea className={`${fieldClass} min-h-40 font-mono text-sm`} value={bulk} onChange={(e) => setBulk(e.target.value)} spellCheck={false} />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={importBulk} disabled={!bulk.trim()}>
                Add to collection
              </Button>
              {message && (
                <span role="status" className="text-sm text-soft">
                  {message}
                </span>
              )}
            </div>
          </div>
        </Panel>

        <Panel
          title="Owned"
          action={<input aria-label="Filter collection" className={`${fieldClass} w-56`} placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          className="flex-[2_1_480px]"
        >
          {shown.length === 0 ? (
            <p className="m-0 text-soft">{rows?.length ? 'No matches.' : 'Nothing here yet. Cards you add show up here, and decks mark what you still need.'}</p>
          ) : (
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-6 p-0">
              {shown.map((r) => (
                <li key={r.key} className="flex items-center gap-3 border-b border-raised py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  <button type="button" aria-label={`Remove one ${r.name}`} className="size-9 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line" onClick={() => setOwned(r.name, r.quantity - 1)}>
                    −
                  </button>
                  <span className="w-6 text-center tabular-nums">{r.quantity}</span>
                  <button type="button" aria-label={`Add one ${r.name}`} className="size-9 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line" onClick={() => setOwned(r.name, r.quantity + 1)}>
                    +
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
