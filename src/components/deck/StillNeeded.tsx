// The cards a deck still needs that the collection doesn't cover: how many,
// what they cost, which ones, and one button to put them on the wish list.
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { addToWishlist, removeFromWishlist, useWishlist } from '../../data/repo';
import { cardsToBuy } from '../../lib/buildPlan';
import { sameCardKey } from '../../lib/scryfall';
import type { ResolvedEntry } from '../../lib/stats';
import { money, totals, unitPrice, wishedFor, type WishLine } from '../../lib/wishlist';
import { Button } from '../ui';

const copies = (lines: { quantity: number }[]) => lines.reduce((n, l) => n + l.quantity, 0);
const cards = (n: number) => `${n} card${n === 1 ? '' : 's'}`;

export function StillNeeded({ deckId, entries, owned }: { deckId: string; entries: ResolvedEntry[]; owned: Map<string, number> }) {
  const wishlist = useWishlist();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  /** What the button last added, for Undo. */
  const [added, setAdded] = useState<WishLine[]>();

  const needed = useMemo(() => cardsToBuy(entries, owned, new Map()), [entries, owned]);
  const toAdd = useMemo(() => wishlist && cardsToBuy(entries, owned, wishedFor(wishlist, deckId)), [entries, owned, wishlist, deckId]);
  if (!toAdd || !needed.length) return null;

  const total = copies(needed);
  const left = copies(toAdd);
  const leftOf = new Map(toAdd.map((l) => [sameCardKey(l.name), l.quantity]));
  const priced = needed.map((l) => ({ key: l.name, quantity: l.quantity }));
  const cost = totals(priced, new Map(needed.map((l) => [l.name, l.card])));

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try {
      await work();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const add = () =>
    run(async () => {
      const lines = toAdd.map(({ card: _card, ...line }) => line);
      await addToWishlist(deckId, lines);
      setAdded(lines);
    });
  const undo = () =>
    run(async () => {
      if (added) await removeFromWishlist(deckId, added);
      setAdded(undefined);
    });

  return (
    <div className="mb-4 rounded-xl bg-ink px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 text-[15px]">
          <span className="font-semibold">{`${cards(total)} still needed`}</span>
          {cost.length > 0 && <span className="text-muted">{` · ${cost.map(money).join(' + ')}`}</span>}
          <div role="status" className="text-[13px] text-soft">
            {left === 0 ? (
              <>
                {total === 1 ? 'It’s on your ' : 'All on your '}
                <Link to="/wishlist" className="text-bone underline underline-offset-2">
                  wish list
                </Link>
              </>
            ) : (
              left < total && `${total - left} already on your wish list`
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" className="min-h-9 px-3 text-[13px]" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide cards' : 'Show cards'}
          </Button>
          {left > 0 ? (
            <Button variant="outline" className="min-h-9 px-4 text-[13px]" disabled={busy} onClick={() => void add()}>
              {left < total ? `Add the other ${left} to wish list` : 'Add to wish list'}
            </Button>
          ) : (
            added && (
              <Button variant="outline" className="min-h-9 px-4 text-[13px]" disabled={busy} onClick={() => void undo()}>
                Undo
              </Button>
            )
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="m-0 mt-2 text-[13px] text-minus">
          Couldn’t change your wish list. Try again.
        </p>
      )}
      {open && (
        <ul className="m-0 mt-3 list-none columns-[260px] gap-6 border-t border-raised p-0 pt-2 text-sm">
          {needed.map((l) => {
            const price = unitPrice(l.card);
            const listed = l.quantity - (leftOf.get(sameCardKey(l.name)) ?? 0);
            return (
              <li key={l.name} className="flex break-inside-avoid items-baseline gap-2 py-1">
                <span className="w-5 shrink-0 text-right tabular-nums text-soft">{l.quantity}</span>
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
                {listed > 0 && <span className="shrink-0 text-[12px] text-plus">{listed === l.quantity ? 'on wish list' : `${listed} on wish list`}</span>}
                <span className="shrink-0 tabular-nums text-muted">{price ? money({ ...price, amount: price.amount * l.quantity }) : 'No price'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
