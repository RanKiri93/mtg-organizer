// Finishing a deck built from scratch: a checklist of what to look at, the
// cards still to buy (with a button to put them on the wish list), and the
// switch to a finished deck. Nothing on the checklist blocks it.
import { useMemo, useState } from 'react';
import { addToWishlist, updateDeck, useWishlist } from '../../data/repo';
import { sameCardKey } from '../../lib/scryfall';
import type { Deck, DeckBrief } from '../../data/db';
import type { ResolvedEntry } from '../../lib/stats';
import { cardsToBuy, finishChecks } from '../../lib/buildPlan';
import { Button } from '../ui';

const usd = (n: number) => `$${n.toFixed(2)}`;

export function BuildFinish({ deck, brief, main, side, owned, dirty, onCancel }: { deck: Deck; brief: DeckBrief; main: ResolvedEntry[]; side: ResolvedEntry[]; owned?: Map<string, number>; dirty: boolean; onCancel: () => void }) {
  const wishlist = useWishlist();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);

  const checks = finishChecks(main, side, deck.format, brief, owned);
  // Copies already on the wish list for this deck don't count again.
  const wished = useMemo(() => new Map((wishlist ?? []).map((w) => [sameCardKey(w.name), w.decks.find((d) => d.deckId === deck.id)?.quantity ?? 0])), [wishlist, deck.id]);
  const toBuy = wishlist ? cardsToBuy([...main, ...side], owned, wished) : [];
  const copies = toBuy.reduce((n, l) => n + l.quantity, 0);
  const cost = toBuy.reduce((n, l) => n + (l.priceUsd ?? 0) * l.quantity, 0);
  const onList = [...wished.values()].reduce((n, q) => n + q, 0);

  const addAll = async () => {
    setBusy(true);
    try {
      await addToWishlist(
        deck.id,
        toBuy.map(({ card: _card, ...line }) => line),
      );
      setAdded(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-5 border-t border-raised pt-4">
      <h3 className="m-0 mb-3 font-display text-lg font-semibold">Ready to call it done?</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {checks.map((c) => (
          <li key={c.text} className="flex items-start gap-2.5 text-[15px]">
            <span aria-hidden="true" className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[12px] font-bold ${c.ok ? 'bg-plus-bg text-plus' : 'bg-warn-bg text-warn'}`}>
              {c.ok ? '✓' : '!'}
            </span>
            <span className={c.ok ? 'text-soft' : 'text-bone'}>
              <span className="sr-only">{c.ok ? 'Done: ' : 'Check: '}</span>
              {c.text}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3">
        {!wishlist ? (
          <span className="text-sm text-muted">Checking your wish list…</span>
        ) : copies > 0 ? (
          <>
            <span className="text-[15px]">
              {`${copies} card${copies === 1 ? '' : 's'} to buy`}
              <span className="text-muted">{` · ${usd(cost)}${onList ? ` · ${onList} already on your wish list` : ''}`}</span>
            </span>
            <Button variant="outline" className="min-h-9 px-4 text-[13px]" disabled={busy} onClick={() => void addAll()}>
              Add them to the wish list
            </Button>
          </>
        ) : (
          <span className="text-sm text-soft">{added ? 'Added to your wish list.' : onList ? 'Every card you need is on your wish list or in your collection.' : 'You own every card in the deck.'}</span>
        )}
      </div>

      {dirty && <p className="m-0 mt-3 text-[13px] text-warn">You have unsaved changes. Save them first so the finished deck includes them.</p>}

      <div className="mt-4 flex flex-wrap gap-2.5">
        <Button disabled={dirty} onClick={() => void updateDeck(deck.id, { status: undefined })}>
          Mark as done
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Keep building
        </Button>
      </div>
    </div>
  );
}
