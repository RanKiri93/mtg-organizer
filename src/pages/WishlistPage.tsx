// Cards you mean to buy: filled from deck saves (when the save bar's box is
// ticked) or by hand. Shows today's price against the price when
// added, links each card to Cardmarket, copies the list for a wants-list
// import, and moves bought cards into the collection.
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { WishItem } from '../data/db';
import { addToWishlist, gotWish, resolveCards, setWishQuantity, useDecks, useOwnedMap, useResolvedEntries, useWishlist } from '../data/repo';
import type { Card } from '../lib/scryfall';
import { cardmarketLink, money, totals, unitPrice, wishText } from '../lib/wishlist';
import { CardSearch } from '../components/CardSearch';
import { Button, Panel } from '../components/ui';

type View = 'all' | 'deck';
const chip = (on: boolean) => `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;
const round = 'size-9 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line';

function Row({ item, card, owned, deckName, inDeck }: { item: WishItem; card?: Card; owned: number; deckName: (id: string) => string | null; inDeck: (id: string, key: string) => boolean }) {
  const now = unitPrice(card);
  const then = now?.currency === '€' ? item.addedPriceEur : item.addedPriceUsd;
  const change = now && then !== undefined && Math.abs(now.amount - then) >= 0.01 ? now.amount - then : 0;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-raised py-2.5 text-sm">
      <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
        <a href={cardmarketLink(item.name, card)} target="_blank" rel="noopener noreferrer" className="truncate text-[15px] text-bone no-underline hover:underline" title="Open on Cardmarket">
          {item.name}
        </a>
        <div className="flex flex-wrap gap-1.5 text-[12px]">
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
      </div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`One less ${item.name}`} className={round} onClick={() => setWishQuantity(item.key, item.quantity - 1)}>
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
        <Button variant="outline" className="min-h-9 px-3 text-[13px]" title="Adds these copies to your collection and takes them off the list" onClick={() => void gotWish(item.key)}>
          Got it
        </Button>
        <button type="button" aria-label={`Remove ${item.name} from the wish list`} title="Remove" className="grid size-9 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-muted hover:bg-raised hover:text-bone" onClick={() => void setWishQuantity(item.key, 0)}>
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

  const entries = useMemo(() => items?.map((i) => ({ name: i.name, quantity: i.quantity })), [items]);
  const resolved = useResolvedEntries(entries);
  const cards = useMemo(() => new Map((resolved.entries ?? []).map((e, i) => [items![i].key, e.card])), [resolved.entries, items]);

  const deckById = useMemo(() => new Map((decks ?? []).map((d) => [d.id, d])), [decks]);
  const deckName = (id: string) => deckById.get(id)?.name ?? null;
  const inDeck = (id: string, key: string) => {
    const d = deckById.get(id);
    return !!d && [...d.main, ...d.side].some((e) => e.name.trim().toLowerCase() === key && e.quantity > 0);
  };

  const list = items ?? [];
  const count = list.reduce((n, i) => n + i.quantity, 0);
  const sums = totals(list, cards);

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
        <span className="text-muted">{`${count} card${count === 1 ? '' : 's'}${sums.length ? ` · ${sums.map(money).join(' + ')}` : ''}`}</span>
      </div>

      <Panel
        title="To buy"
        action={
          list.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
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
                  {g.items.map((it) => (
                    <Row key={it.key} item={it} card={cards.get(it.key)} owned={owned?.get(it.key) ?? 0} deckName={deckName} inDeck={inDeck} />
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap items-center gap-2">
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
              , create a list and paste it with “Add deck list”; MTGMint and most other shops take the same format in their bulk search. Prices are in dollars (TCGplayer’s, as Scryfall reports them), refreshed weekly, so Cardmarket’s own prices may differ; euros only where no dollar price exists.
            </p>
          </div>
        )}
      </Panel>

      <Panel title="Add a card">
        <CardSearch label="Add one copy to the wish list" onPick={(name) => void addByHand(name)} />
      </Panel>
    </div>
  );
}
