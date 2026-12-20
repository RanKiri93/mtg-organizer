import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import type { Deck } from '../data/db';
import { useCachedEntries, useCard, useDecks, useFreshDeckCards } from '../data/repo';
import { ManaRing, colorShares } from '../components/deck/palette';
import { loadDraft } from '../lib/draftStore';
import { tournamentProblems } from '../lib/legality';
import { formatRecord, record } from '../lib/matches';
import { createExampleDeck } from '../data/exampleDeck';
import { Button, Chip } from '../components/ui';
import { RecentlyDeleted, UndoDelete } from '../components/RecentlyDeleted';

const count = (d: Deck) => d.main.reduce((n, e) => n + e.quantity, 0);

function DeckTile({ deck, index }: { deck: Deck; index: number }) {
  const cover = useCard(deck.coverCard);
  const entries = useCachedEntries(deck.main);
  const side = useCachedEntries(deck.side);
  const shares = entries ? colorShares(entries) : [];
  const issues = useMemo(() => (entries && side ? tournamentProblems(deck, entries, side) : []), [deck, entries, side]);
  const unsaved = useMemo(() => !!loadDraft(deck.id), [deck]);
  return (
    <motion.li initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.05, duration: 0.4, ease: 'easeOut' }}>
      <Link
        to={`/decks/${deck.id}`}
        className="group relative flex aspect-[4/3] items-end overflow-hidden rounded-[var(--radius-panel)] bg-raised text-bone no-underline"
      >
        {cover?.artCrop && (
          <img
            src={cover.artCrop}
            alt=""
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent from-30% to-ink/95" />
        {shares.length > 0 && (
          <>
            <span className="absolute right-3 top-3 rounded-full bg-ink/60 p-1.5 backdrop-blur-md">
              <ManaRing shares={shares} size={26} label={false} />
            </span>
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-1"
              style={{ background: `linear-gradient(90deg, ${shares.map((sh, i) => `var(--color-mana-${sh.color.toLowerCase()}) ${(shares.slice(0, i).reduce((n, x) => n + x.share, 0) * 100).toFixed(1)}% ${(shares.slice(0, i + 1).reduce((n, x) => n + x.share, 0) * 100).toFixed(1)}%`).join(', ')})` }}
            />
          </>
        )}
        <div className="relative w-full p-5">
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            <Chip>{deck.format[0].toUpperCase() + deck.format.slice(1)}</Chip>
            {deck.archetype && <Chip>{deck.archetype}</Chip>}
            {deck.status === 'building' && <span className="rounded-full bg-warn-bg/90 px-3 py-1.5 text-[13px] font-semibold text-warn backdrop-blur-md">Building</span>}
            {unsaved && <span className="rounded-full bg-warn-bg/90 px-3 py-1.5 text-[13px] font-semibold text-warn backdrop-blur-md">Unsaved changes</span>}
            {issues.length > 0 && <span className="rounded-full bg-minus-bg/90 px-3 py-1.5 text-[13px] font-semibold text-minus backdrop-blur-md">Not legal</span>}
          </div>
          <h2 className="m-0 font-display text-[28px] font-extrabold leading-none tracking-tight">{deck.name}</h2>
          <p className="m-0 mt-1.5 text-[13px] text-soft">
            {count(deck)} cards{deck.side.length ? ` · ${deck.side.reduce((n, e) => n + e.quantity, 0)} sideboard` : ''}
            {deck.matches?.length ? ` · ${formatRecord(record(deck.matches))} in matches` : ''}
          </p>
          {issues.length > 0 && (
            <p className="m-0 mt-1 text-[13px] text-minus">
              {issues[0].text}
              {issues.length > 1 && ` · ${issues.length - 1} more issue${issues.length === 2 ? '' : 's'}`}
            </p>
          )}
        </div>
      </Link>
    </motion.li>
  );
}

function ExampleButton({ variant }: { variant: 'solid' | 'outline' }) {
  const navigate = useNavigate();
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const load = async () => {
    setState('loading');
    try {
      navigate(`/decks/${await createExampleDeck()}`);
    } catch {
      setState('error');
    }
  };
  return (
    <>
      <Button variant={variant} onClick={load} disabled={state === 'loading'}>
        {state === 'loading' ? 'Loading cards…' : 'Load example deck'}
      </Button>
      {state === 'error' && (
        <span role="alert" className="text-sm text-minus">
          Couldn't reach Scryfall. Check your connection and try again.
        </span>
      )}
    </>
  );
}

export function DeckLibrary() {
  const decks = useDecks();
  useFreshDeckCards(decks);
  if (!decks) return null;
  const played = decks.filter((d) => d.matches?.length);

  return (
    <div>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 font-display text-[clamp(44px,7vw,88px)] font-extrabold leading-[0.95] tracking-tight">Your decks</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          {decks.length > 0 && <ExampleButton variant="outline" />}
          <Link to="/decks/new" className="inline-flex min-h-11 items-center rounded-full border border-bone/40 px-5 text-[15px] font-semibold text-bone no-underline hover:bg-bone/10">
            Import a list
          </Link>
          <Link to="/decks/build" className="inline-flex min-h-11 items-center rounded-full bg-bone px-5 text-[15px] font-semibold text-ink no-underline hover:bg-white">
            Build from scratch
          </Link>
        </div>
      </div>

      {played.length > 0 && (
        <Link to="/results" className="mb-4 flex min-h-11 flex-wrap items-center gap-x-3 rounded-[var(--radius-panel)] bg-panel px-5 py-3 text-bone no-underline hover:bg-raised">
          <span className="font-semibold">Results</span>
          <span className="text-soft">{`${formatRecord(record(played.flatMap((d) => d.matches!)))} in matches with ${played.length} deck${played.length === 1 ? '' : 's'}`}</span>
          <span aria-hidden="true" className="ml-auto text-muted">
            →
          </span>
        </Link>
      )}

      <UndoDelete />

      {decks.length === 0 ? (
        <div className="rounded-[var(--radius-hero)] bg-panel px-6 py-16 text-center">
          <h2 className="m-0 font-display text-3xl font-extrabold">No decks yet</h2>
          <p className="mx-auto mb-6 mt-2 max-w-md text-soft">Load the example deck to look around, build one from an idea, or paste a list from MTGO, Arena, Moxfield or MTGGoldfish.</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <ExampleButton variant="solid" />
            <Link to="/decks/build" className="inline-flex min-h-11 items-center rounded-full border border-bone/40 px-5 text-[15px] font-semibold text-bone no-underline hover:bg-bone/10">
              Build from scratch
            </Link>
            <Link to="/decks/new" className="inline-flex min-h-11 items-center rounded-full border border-bone/40 px-5 text-[15px] font-semibold text-bone no-underline hover:bg-bone/10">
              Import a list
            </Link>
          </div>
        </div>
      ) : (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4 p-0">
          {decks.map((d, i) => (
            <DeckTile key={d.id} deck={d} index={i} />
          ))}
        </ul>
      )}

      <RecentlyDeleted />
    </div>
  );
}
