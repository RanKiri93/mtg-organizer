import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Capacitor } from '@capacitor/core';
import { addToCollection, ensureCards, setOwned, undoImport, useCollection, useDecks, useResolvedEntries } from '../data/repo';
import { collectionCsv, collectionRows, filterRows, listed, sortRows, type CollectionFilter, type CollectionRow, type CollectionSort } from '../lib/collection';
import { readCsv, type OwnedChange } from '../lib/importCollection';
import { parseDeck, renameCard } from '../lib/parseDeck';
import { sameCard, type Card } from '../lib/scryfall';
import { money, totals, unitPrice, wishText } from '../lib/wishlist';
import { useCardPreview, useTapPreview } from '../components/CardPreview';
import { CardSearch } from '../components/CardSearch';
import { CollectionImport, type ImportSource } from '../components/CollectionImport';
import { NameFixes } from '../components/NameFixes';
import { Button, Panel, fieldClass } from '../components/ui';

const round = 'size-9 shrink-0 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line';
const chip = (on: boolean) => `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;

const FILTERS: [CollectionFilter, string][] = [
  ['all', 'All'],
  ['used', 'In a deck'],
  ['unused', 'Not in any deck'],
  ['spare', 'Spare copies'],
  ['short', 'Not enough for all decks'],
];

const EMPTY: Record<CollectionFilter, string> = {
  all: 'No matches.',
  used: 'None of these cards are in a deck.',
  unused: 'Every one of these cards is in a deck.',
  spare: 'Nothing left over: apart from any basic lands, your decks use every copy you own.',
  short: 'You own enough copies of these cards to have all your decks built at once.',
};

/** Card data for the owned cards. Keeps what it had while a newly added card loads, so prices don't blink. */
function useCardsFor(rows: { key: string; name: string }[] | undefined) {
  const names = rows?.map((r) => r.name).join('\n');
  // Only the names matter here: changing a quantity shouldn't look every card up again.
  const entries = useMemo(() => (names ? names.split('\n').map((name) => ({ name, quantity: 1 })) : undefined), [names]);
  const { entries: resolved, error } = useResolvedEntries(entries);
  const [cards, setCards] = useState<Map<string, Card>>(() => new Map());
  useEffect(() => {
    if (resolved) setCards(new Map(resolved.flatMap((e) => (e.card ? [[e.card.key, e.card] as const] : []))));
  }, [resolved]);
  return { cards, error };
}

const Row = memo(function Row({ item: { row, card, uses, needed, short, spare }, showSpare }: { item: CollectionRow; showSpare: boolean }) {
  const preview = useCardPreview(card?.image);
  const tap = useTapPreview(card?.image);
  const price = unitPrice(card);
  return (
    // Rows off screen are skipped until scrolled to, so a collection of thousands stays quick.
    <li className="flex items-center gap-2.5 border-b border-raised py-2 text-sm [contain-intrinsic-size:auto_62px] [content-visibility:auto]">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline gap-2">
          {tap ? (
            <button type="button" onClick={tap} className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-[15px] text-bone">
              {row.name}
            </button>
          ) : (
            <span {...preview} className="min-w-0 truncate text-[15px]">
              {row.name}
            </span>
          )}
          {price && <span className="shrink-0 text-[12px] tabular-nums text-muted">{money(price)}</span>}
        </div>
        {(uses.length > 0 || showSpare) && (
          <div className="flex flex-wrap gap-1.5 text-[12px]">
            {showSpare && <span className="rounded-full bg-plus-bg px-2 py-0.5 text-plus">{`${spare} spare`}</span>}
            {uses.map((u) => (
              <Link key={u.deckId} to={`/decks/${u.deckId}`} className="max-w-full truncate rounded-full bg-raised px-2 py-0.5 text-soft no-underline hover:bg-line">
                {`${u.quantity} in ${u.name}`}
              </Link>
            ))}
            {short > 0 && (
              <span className="rounded-full bg-warn-bg px-2 py-0.5 text-warn" title={uses.length > 1 ? `Your decks use ${needed} copies between them` : `This deck uses ${needed} copies`}>
                {`${short} more needed`}
              </span>
            )}
          </div>
        )}
      </div>
      <button type="button" aria-label={`Remove one ${row.name}`} className={round} onClick={() => setOwned(row.name, row.quantity - 1)}>
        −
      </button>
      <span className="w-6 shrink-0 text-center tabular-nums">{row.quantity}</span>
      <button type="button" aria-label={`Add one ${row.name}`} className={round} onClick={() => setOwned(row.name, row.quantity + 1)}>
        +
      </button>
    </li>
  );
});

export function CollectionPage() {
  const rows = useCollection();
  const decks = useDecks();
  const { cards, error } = useCardsFor(rows);
  const [bulk, setBulk] = useState('');
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<CollectionFilter>('all');
  const [sort, setSort] = useState<CollectionSort>('name');
  const [message, setMessage] = useState<string>();
  const [importing, setImporting] = useState(false);
  const [source, setSource] = useState<ImportSource>();
  const [imported, setImported] = useState<OwnedChange[]>();
  /** Pasted names Scryfall didn't know, while they're still in the box. */
  const [unknown, setUnknown] = useState<string[]>([]);
  const stillUnknown = useMemo(() => {
    if (!unknown.length) return [];
    const { main, side } = parseDeck(bulk);
    return unknown.filter((n) => [...main, ...side].some((e) => sameCard(e.name, n)));
  }, [unknown, bulk]);
  const fileInput = useRef<HTMLInputElement>(null);

  const all = useMemo(() => collectionRows(rows ?? [], decks ?? [], cards), [rows, decks, cards]);
  const search = useDeferredValue(text);
  const shown = useMemo(() => sortRows(filterRows(all, filter, search), sort), [all, filter, search, sort]);
  const shownList = useMemo(() => listed(shown, filter), [shown, filter]);
  const summary = (list: ReturnType<typeof listed>) => {
    const count = list.reduce((n, r) => n + r.quantity, 0);
    return [`${count} card${count === 1 ? '' : 's'}`, `${list.length} unique`, totals(list, cards).map(money).join(' + ')].filter(Boolean).join(' · ');
  };

  const [copied, setCopied] = useState(false);
  const copyList = async () => {
    const list = wishText(shownList);
    try {
      await navigator.clipboard.writeText(list);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('Copy the list:', list);
    }
  };
  const saveList = () => {
    const url = URL.createObjectURL(new Blob([collectionCsv(shownList)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filter === 'spare' ? 'spare-cards.csv' : 'collection.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const review = (next: ImportSource) => {
    setMessage(undefined);
    setImported(undefined);
    setSource(next);
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      review({ name: file.name, text: await file.text() });
    } catch {
      setMessage('That file couldn’t be opened.');
    }
  };

  const onImported = (changes: OwnedChange[], left: string[]) => {
    setSource(undefined);
    setImported(changes);
    // A pasted export is dealt with now; anything else in the box is the player's own and stays.
    setBulk((b) => [...(readCsv(b) ? [] : [b.trimEnd()]), ...left].filter(Boolean).join('\n'));
    const net = changes.reduce((n, c) => n + c.after - c.before, 0);
    setMessage(
      `Imported: ${changes.length.toLocaleString()} card${changes.length === 1 ? '' : 's'} changed, ${Math.abs(net).toLocaleString()} ${net < 0 ? 'fewer' : 'more'} in all.${left.length ? ` ${left.length.toLocaleString()} line${left.length === 1 ? ' wasn’t' : 's weren’t'} recognised and ${left.length === 1 ? 'is' : 'are'} in the box above to fix.` : ''}`,
    );
  };

  const undo = async () => {
    if (!imported) return;
    setImported(undefined);
    try {
      await undoImport(imported);
      setMessage('Import undone.');
    } catch (e) {
      setImported(imported);
      setMessage((e as Error).message);
    }
  };

  const importBulk = async () => {
    setImported(undefined);
    setUnknown([]);
    if (readCsv(bulk)) return review({ name: 'Pasted export', text: bulk });
    const { main, side, unparsed } = parseDeck(bulk);
    const entries = [...main, ...side];
    if (!entries.length) {
      setMessage('No cards found. Put a number in front of each name, like "4 Lightning Bolt".');
      return;
    }
    setImporting(true);
    setMessage('Checking names with Scryfall…');
    try {
      const notFound = await ensureCards(entries.map((e) => e.name));
      const bad = new Set(notFound.map((n) => n.toLowerCase()));
      const isBad = (e: { name: string }) => bad.has(e.name.toLowerCase());
      const good = entries.filter((e) => !isBad(e));
      await addToCollection(good);
      // What couldn't be added stays in the box, ready to be corrected and added again.
      const left = [...entries.filter(isBad).map((e) => `${e.quantity} ${e.name}`), ...unparsed];
      setBulk(left.join('\n'));
      setUnknown(entries.filter(isBad).map((e) => e.name));
      const added = good.reduce((n, e) => n + e.quantity, 0);
      setMessage(`Added ${added} card${added === 1 ? '' : 's'}.${left.length ? ` ${left.length} line${left.length === 1 ? ' wasn’t' : 's weren’t'} recognised and ${left.length === 1 ? 'is' : 'are'} still in the box to fix.` : ''}`);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 font-display text-[clamp(44px,7vw,88px)] font-extrabold leading-[0.95] tracking-tight">Collection</h1>
        {rows && <span className="text-muted">{summary(listed(all, 'all'))}</span>}
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <Panel title="Add cards" className="flex-[1_1_300px]">
          <div className="flex flex-col gap-4">
            <CardSearch label="Add one copy" onPick={(name) => addToCollection([{ name, quantity: 1 }])} />
            <div>
              <span className="mb-1.5 block text-[13px] text-muted">Or import a file (CSV) from ManaBox, Moxfield, Deckbox or another collection app</span>
              {/* No file-type filter: Android hides CSV files that other apps saved under a different type. */}
              <input
                ref={fileInput}
                type="file"
                hidden
                aria-label="Collection file"
                onChange={(e) => {
                  pickFile(e.target.files?.[0]);
                  // So choosing the same file again still counts as a change.
                  e.target.value = '';
                }}
              />
              {source && rows ? (
                <CollectionImport key={source.name + source.text.length} source={source} rows={rows} onDone={onImported} onCancel={() => setSource(undefined)} />
              ) : (
                <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={importing || !rows}>
                  Choose file
                </Button>
              )}
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">Or paste a list ("4 Lightning Bolt" per line)</span>
              <textarea className={`${fieldClass} min-h-40 font-mono text-sm`} value={bulk} onChange={(e) => setBulk(e.target.value)} readOnly={importing} spellCheck={false} />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={importBulk} disabled={importing || !!source || !bulk.trim()}>
                Add to collection
              </Button>
              {message && (
                <span role="status" className="text-sm text-soft">
                  {message}
                </span>
              )}
              {imported && imported.length > 0 && (
                <Button variant="outline" onClick={undo}>
                  Undo import
                </Button>
              )}
            </div>
            {stillUnknown.length > 0 && !importing && <NameFixes names={stillUnknown} onFix={(from, to) => setBulk((b) => renameCard(b, from, to))} />}
          </div>
        </Panel>

        <Panel
          title="Owned"
          action={<input aria-label="Filter collection" className={`${fieldClass} max-w-56`} placeholder="Filter by name…" value={text} onChange={(e) => setText(e.target.value)} />}
          className="flex-[2.5_1_480px] max-sm:basis-full"
        >
          {rows && rows.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              {!!decks?.length &&
                FILTERS.map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={filter === key} className={chip(filter === key)} onClick={() => setFilter(key)}>
                    {label}
                  </button>
                ))}
              <select aria-label="Sort collection" className="ml-auto min-h-9 cursor-pointer rounded-full border border-line bg-panel px-3 text-[13px] text-soft" value={sort} onChange={(e) => setSort(e.target.value as CollectionSort)}>
                <option value="name">Name</option>
                <option value="price">Highest price</option>
              </select>
            </div>
          )}
          {error && (
            <p role="alert" className="m-0 mb-3 text-sm text-minus">
              Couldn't reach Scryfall, so some prices may be missing.
            </p>
          )}
          {!rows ? (
            <p className="m-0 text-muted">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="m-0 text-soft">{rows.length ? (search.trim() ? EMPTY.all : EMPTY[filter]) : 'Nothing here yet. Cards you add show up here, and decks mark what you still need.'}</p>
          ) : (
            <>
              <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {(shown.length < all.length || filter === 'spare') && (
                  <p className="m-0 text-[13px] text-muted">
                    {filter === 'spare' ? `${summary(shownList)} left over with all your decks built` : summary(shownList)}
                  </p>
                )}
                <div className="ml-auto flex flex-wrap gap-1.5">
                  <button type="button" className={chip(false)} onClick={copyList}>
                    <span role="status">{copied ? 'List copied' : 'Copy list'}</span>
                  </button>
                  {/* The phone app can't download files; copying works there. */}
                  {!Capacitor.isNativePlatform() && (
                    <button type="button" className={chip(false)} onClick={saveList}>
                      Save as CSV
                    </button>
                  )}
                </div>
              </div>
              <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-x-6 p-0">
                {shown.map((r) => (
                  <Row key={r.row.key} item={r} showSpare={filter === 'spare'} />
                ))}
              </ul>
              <p className="m-0 mt-3 text-[12px] text-muted">
                Prices are for one copy of the printing Scryfall shows by default, refreshed weekly, so your own copies may be worth more or less.
              </p>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}
