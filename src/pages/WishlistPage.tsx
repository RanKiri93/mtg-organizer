// Cards you mean to buy: filled from deck saves (when the save bar's box is
// ticked) or by hand. Shows today's price against the price when
// added and the cheapest printing to buy, links each card to Cardmarket, copies the list for a wants-list
// import, and moves bought cards into the collection, one at a time or by
// ticking off what came in an order.
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { WishItem } from '../data/db';
import { takeFromWishlist, undoTaken, type Taken } from '../data/arrivals';
import { useCheapestPrints } from '../data/prints';
import { addToWishlist, resolveCards, setWishQuantity, useDecks, useOwnedMap, useResolvedEntries, useWishlist } from '../data/repo';
import { sameCard, type Card, type CheapestPrint } from '../lib/scryfall';
import { cardmarketLink, cheaperPrint, money, pricedCard, totals, unitPrice, wishText } from '../lib/wishlist';
import { CardSearch } from '../components/CardSearch';
import { Button, Panel } from '../components/ui';

type View = 'all' | 'deck';
const chip = (on: boolean) => `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;
const round = 'size-9 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line';

const cardCount = (n: number) => `${n} card${n === 1 ? '' : 's'}`;

/** One card while ticking off an order: tap it when every copy came, or count the copies that did. */
function ArrivedRow({ item, came, onChange }: { item: WishItem; came: number; onChange: (came: number) => void }) {
  const all = came === item.quantity;
  return (
    <li className="flex items-center gap-2 border-b border-raised py-1.5 text-sm">
      <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 shrink-0 cursor-pointer accent-plus"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = came > 0 && !all;
          }}
          onChange={() => onChange(all ? 0 : item.quantity)}
        />
        <span className={`min-w-0 truncate text-[15px] ${came ? 'text-bone' : 'text-soft'}`}>{item.name}</span>
      </label>
      {item.quantity > 1 && (
        <button type="button" aria-label={`One less ${item.name} arrived`} className={`${round} shrink-0 disabled:opacity-40`} disabled={came === 0} onClick={() => onChange(came - 1)}>
          −
        </button>
      )}
      <span className={`w-14 shrink-0 text-center tabular-nums ${came ? 'text-plus' : 'text-muted'}`}>{`${came} of ${item.quantity}`}</span>
      {item.quantity > 1 && (
        <button type="button" aria-label={`One more ${item.name} arrived`} className={`${round} shrink-0 disabled:opacity-40`} disabled={all} onClick={() => onChange(came + 1)}>
          +
        </button>
      )}
    </li>
  );
}

/** Stays in view at the bottom of the screen however long the list is. */
function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:px-6">
      <div className="pointer-events-auto mx-auto flex max-w-[640px] flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[var(--radius-panel)] border border-line bg-raised/95 px-5 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.5)] backdrop-blur-md">
        {children}
      </div>
    </div>
  );
}

interface RowProps {
  item: WishItem;
  card?: Card;
  print?: CheapestPrint;
  owned: number;
  deckName: (id: string) => string | null;
  inDeck: (id: string, key: string) => boolean;
  /** Takes copies off the list, into the collection when bought. */
  onTake: (lines: { key: string; quantity: number }[], bought: boolean) => void;
}

function Row({ item, card, print, owned, deckName, inDeck, onTake }: RowProps) {
  const now = unitPrice(card);
  const then = now?.currency === '€' ? item.addedPriceEur : item.addedPriceUsd;
  const change = now && then !== undefined && Math.abs(now.amount - then) >= 0.01 ? now.amount - then : 0;
  const cheaper = cheaperPrint(card, print);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-raised py-2.5 text-sm">
      <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
        <a href={cardmarketLink(item.name, card)} target="_blank" rel="noopener noreferrer" className="truncate text-[15px] text-bone no-underline hover:underline" title="Open on Cardmarket">
          {item.name}
        </a>
        <div className="flex flex-wrap gap-1.5 text-[12px] empty:hidden">
          {item.decks.map((d) => {
            const name = deckName(d.deckId);
            const gone = !name || !inDeck(d.deckId, item.key);
            return (
              <span key={d.deckId} className={`rounded-full px-2 py-0.5 ${gone ? 'bg-warn-bg text-warn' : 'bg-raised text-soft'}`} title={gone ? 'This card is no longer in that deck' : undefined}>
                {name ? `${name}${gone ? ' (cut)' : ''}` : 'Deleted deck'}
              </span>
            );
          })}
          {owned > 0 && <span className="rounded-full bg-plus-bg px-2 py-0.5 text-plus">{`You own ${owned}`}</span>}
        </div>
        {cheaper && (
          <a href={cardmarketLink(item.name, cheaper)} target="_blank" rel="noopener noreferrer" className="self-start py-0.5 text-[13px] text-soft no-underline hover:underline" title="Open this printing on Cardmarket">
            {`Cheapest from ${cheaper.set}: ${money({ amount: cheaper.priceUsd, currency: '$' })} each, `}
            <span className="text-plus">{`saves ${money({ amount: (card!.priceUsd! - cheaper.priceUsd) * item.quantity, currency: '$' })}`}</span>
          </a>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`One less ${item.name}`} className={round} onClick={() => (item.quantity > 1 ? void setWishQuantity(item.key, item.quantity - 1) : onTake([item], false))}>
          −
        </button>
        <span className="w-6 text-center tabular-nums">{item.quantity}</span>
        <button type="button" aria-label={`One more ${item.name}`} className={round} onClick={() => setWishQuantity(item.key, item.quantity + 1)}>
          +
        </button>
      </div>
      <div className="w-28 text-right tabular-nums">
        {now ? (
          <>
            <div>{money({ amount: now.amount * item.quantity, currency: now.currency })}</div>
            <div className="text-[12px] text-muted">
              {`${money(now)} each`}
              {change !== 0 && <span className={change > 0 ? 'text-minus' : 'text-plus'}>{` ${change > 0 ? '▲' : '▼'}${Math.abs(change).toFixed(2)}`}</span>}
            </div>
          </>
        ) : (
          <span className="text-muted">No price</span>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button variant="outline" className="min-h-9 px-3 text-[13px]" title="Adds these copies to your collection and takes them off the list" onClick={() => onTake([item], true)}>
          Got it
        </Button>
        <button type="button" aria-label={`Remove ${item.name} from the wish list`} title="Remove" className="grid size-9 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-muted hover:bg-raised hover:text-bone" onClick={() => onTake([item], false)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
    </li>
  );
}

export function WishlistPage() {
  const items = useWishlist();
  const decks = useDecks();
  const owned = useOwnedMap();
  const [view, setView] = useState<View>('all');
  const [copied, setCopied] = useState<string>();
  /** Copies ticked off so far by card, while going through an order. */
  const [arrived, setArrived] = useState<Map<string, number>>();
  const [busy, setBusy] = useState(false);
  /** What last left the list, for Undo. */
  const [last, setLast] = useState<{ taken: Taken; text: string }>();
  const [failed, setFailed] = useState(false);

  const entries = useMemo(() => items?.map((i) => ({ name: i.name, quantity: i.quantity })), [items]);
  const resolved = useResolvedEntries(entries);
  const prints = useCheapestPrints(resolved.entries);
  const cards = useMemo(() => new Map((resolved.entries ?? []).map((e, i) => [items![i].key, pricedCard(e.card, prints.get(e.card?.oracleId ?? ''))])), [resolved.entries, items, prints]);
  const printOf = (key: string) => prints.get(cards.get(key)?.oracleId ?? '');

  const deckById = useMemo(() => new Map((decks ?? []).map((d) => [d.id, d])), [decks]);
  const deckName = (id: string) => deckById.get(id)?.name ?? null;
  const inDeck = (id: string, key: string) => {
    const d = deckById.get(id);
    return !!d && [...d.main, ...d.side].some((e) => sameCard(e.name, key) && e.quantity > 0);
  };

  const list = items ?? [];
  const count = list.reduce((n, i) => n + i.quantity, 0);
  const sums = totals(list, cards);
  const saving = list.reduce((sum, it) => {
    const card = cards.get(it.key);
    const cheaper = cheaperPrint(card, printOf(it.key));
    return cheaper ? sum + (card!.priceUsd! - cheaper.priceUsd) * it.quantity : sum;
  }, 0);
  const cheapestSums = sums.map((s) => (s.currency === '$' ? { ...s, amount: s.amount - saving } : s));

  // The list can shrink while ticking (another device, say), so it always caps the count.
  const cameOf = (it: WishItem) => Math.min(arrived?.get(it.key) ?? 0, it.quantity);
  const came = list.map((it) => ({ key: it.key, quantity: cameOf(it) })).filter((l) => l.quantity > 0);
  const cameCount = came.reduce((n, l) => n + l.quantity, 0);
  const setCame = (changes: [string, number][]) => setArrived((m) => m && new Map([...m, ...changes]));

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const take = (lines: { key: string; quantity: number }[], bought: boolean) =>
    void run(async () => {
      const taken = await takeFromWishlist(lines, bought);
      setArrived(undefined);
      if (!taken.wishes.length) return;
      const n = taken.wishes.reduce((sum, w) => sum + w.quantity, 0);
      const what = taken.wishes.length === 1 ? `${n} ${taken.wishes[0].before.name}` : cardCount(n);
      setLast({ taken, text: bought ? `${what} added to your collection` : `${what} removed from the list` });
    });
  const undo = () =>
    void run(async () => {
      if (last) await undoTaken(last.taken);
      setLast(undefined);
    });

  // By deck: each deck's cards, then the ones added by hand. A card wanted by two decks shows under both.
  const groups = useMemo(() => {
    if (view === 'all') return [{ id: 'all', title: null as string | null, items: list }];
    const byDeck = new Map<string, WishItem[]>();
    const loose: WishItem[] = [];
    for (const it of list) {
      if (!it.decks.length) loose.push(it);
      for (const d of it.decks) byDeck.set(d.deckId, [...(byDeck.get(d.deckId) ?? []), it]);
    }
    return [
      ...[...byDeck].map(([id, its]) => ({ id, title: deckName(id) ?? 'Deleted deck', items: its })),
      ...(loose.length ? [{ id: 'loose', title: 'Added by hand', items: loose }] : []),
    ];
    // deckName reads deckById, which is in the deps.
  }, [view, list, deckById]);

  const copy = async (id: string, its: WishItem[]) => {
    const text = wishText(its);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(undefined), 1500);
    } catch {
      prompt('Copy your wish list:', text);
    }
  };

  const addByHand = async (name: string) => {
    const card = (await resolveCards([name])).get(name);
    await addToWishlist(null, [{ name: card?.name ?? name, quantity: 1, priceEur: card?.priceEur, priceUsd: card?.priceUsd }]);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 font-display text-[clamp(44px,7vw,88px)] font-extrabold leading-[0.95] tracking-tight">Wish list</h1>
        <div className="text-muted sm:text-right">
          <div>{`${count} card${count === 1 ? '' : 's'}${sums.length ? ` · ${sums.map(money).join(' + ')}` : ''}`}</div>
          {saving > 0 && <div className="text-[13px] text-plus">{`${cheapestSums.map(money).join(' + ')} if you buy the cheapest printings`}</div>}
        </div>
      </div>

      <Panel
        title="To buy"
        action={
          list.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {!arrived && (
                <button
                  type="button"
                  className={`${chip(false)} mr-1`}
                  onClick={() => {
                    setLast(undefined);
                    setFailed(false);
                    setArrived(new Map());
                  }}
                >
                  An order arrived
                </button>
              )}
              <button type="button" aria-pressed={view === 'all'} className={chip(view === 'all')} onClick={() => setView('all')}>
                All cards
              </button>
              <button type="button" aria-pressed={view === 'deck'} className={chip(view === 'deck')} onClick={() => setView('deck')}>
                By deck
              </button>
            </div>
          )
        }
      >
        {items === undefined ? (
          <p className="m-0 text-muted">Loading…</p>
        ) : list.length === 0 ? (
          <p className="m-0 text-soft">
            Nothing here yet. When you save changes to a deck, tick “Add new cards to my wish list” in the save bar, or add a card below. Basic lands and cards you own are left out.
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            {arrived && <p className="m-0 text-sm text-soft">Tick the cards that came. Anything you leave unticked stays on the list.</p>}
            {groups.map((g) => (
              <section key={g.id} className="flex flex-col gap-1">
                {g.title && (
                  <h3 className="m-0 flex flex-wrap items-center justify-between gap-2 text-[15px] font-semibold">
                    {deckById.has(g.id) ? (
                      <Link to={`/decks/${g.id}`} className="text-bone no-underline hover:underline">
                        {g.title}
                      </Link>
                    ) : (
                      g.title
                    )}
                    <span className="text-[13px] font-normal text-muted">{totals(g.items, cards).map(money).join(' + ')}</span>
                  </h3>
                )}
                <ul className="m-0 list-none p-0">
                  {g.items.map((it) =>
                    arrived ? (
                      <ArrivedRow key={it.key} item={it} came={cameOf(it)} onChange={(n) => setCame([[it.key, n]])} />
                    ) : (
                      <Row key={it.key} item={it} card={cards.get(it.key)} print={printOf(it.key)} owned={owned?.get(it.key) ?? 0} deckName={deckName} inDeck={inDeck} onTake={take} />
                    ),
                  )}
                </ul>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {arrived && (
                    <Button variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => setCame(g.items.map((it) => [it.key, g.items.every((x) => cameOf(x) === x.quantity) ? 0 : it.quantity]))}>
                      {g.items.every((it) => cameOf(it) === it.quantity) ? 'Untick all' : 'Tick all'}
                    </Button>
                  )}
                  <Button variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => void copy(g.id, g.items)}>
                    {copied === g.id ? 'Copied' : g.title ? `Copy ${g.title}'s list` : 'Copy the list'}
                  </Button>
                </div>
              </section>
            ))}
            <p className="m-0 text-[12px] text-muted">
              The copied list is one “4 Card Name” per line. On Cardmarket, open{' '}
              <a href="https://www.cardmarket.com/en/Magic/Wants" target="_blank" rel="noopener noreferrer" className="text-soft underline underline-offset-2">
                Wants
              </a>
              , create a list and paste it with “Add deck list”; MTGMint and most other shops take the same format in their bulk search. Prices are in dollars (TCGplayer’s, as Scryfall reports them), refreshed weekly, so Cardmarket’s own prices may differ; euros only where no dollar price exists. Cheapest printings leave out foils and versions you can’t play at a tournament, such as gold-bordered cards.
            </p>
          </div>
        )}
      </Panel>

      <Panel title="Add a card">
        <CardSearch label="Add one copy to the wish list" onPick={(name) => void addByHand(name)} />
      </Panel>

      {(arrived || last || failed) && (
        <>
          {/* Room so the bar never covers the end of the page. */}
          <div aria-hidden="true" className="h-24" />
          <BottomBar>
            <span role="status" className="min-w-0 text-[15px]">
              {failed ? <span className="text-minus">Couldn’t change your lists. Try again.</span> : arrived ? `${cardCount(cameCount)} arrived` : last?.text}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {arrived ? (
                <>
                  <Button variant="ghost" className="min-h-10 px-4" disabled={busy} onClick={() => setArrived(undefined)}>
                    Cancel
                  </Button>
                  <Button className="min-h-10 px-4" disabled={busy || !cameCount} onClick={() => take(came, true)}>
                    Add to collection
                  </Button>
                </>
              ) : (
                <>
                  {last && (
                    <Button variant="outline" className="min-h-10 px-4" disabled={busy} onClick={undo}>
                      Undo
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    className="min-h-10 px-4"
                    onClick={() => {
                      setLast(undefined);
                      setFailed(false);
                    }}
                  >
                    Close
                  </Button>
                </>
              )}
            </div>
          </BottomBar>
        </>
      )}
    </div>
  );
}
