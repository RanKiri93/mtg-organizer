import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { SideboardGuide } from '../../data/db';
import { afterSideboarding, playableGuides } from '../../lib/guides';
import type { ResolvedEntry } from '../../lib/stats';
import { isLand, shuffledLibrary } from '../../lib/stats';
import { Button, Panel } from '../ui';
import { useCardPreview, useTapPreview } from '../CardPreview';
import { DrawOdds } from './DrawOdds';
import { GamePicker } from './GamePicker';

interface DrawState {
  library: ResolvedEntry[];
  drawn: number;
  mulligans: number;
  /** Bumped on every shuffle so the deal animation replays. */
  deal: number;
}

function HandCard({ entry, index }: { entry: ResolvedEntry; index: number }) {
  const card = entry.card;
  const preview = useCardPreview(card?.image, card?.backImage);
  const tap = useTapPreview(card?.image, card?.backImage);
  return (
    <motion.figure
      {...preview}
      whileHover={{ y: -6 }}
      className="relative m-0 aspect-[63/88] cursor-zoom-in overflow-hidden rounded-[10px] bg-raised"
      initial={{ opacity: 0, y: -24, rotate: -4 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ delay: Math.min(index, 7) * 0.06, type: 'spring', stiffness: 260, damping: 22 }}
    >
      {card?.image ? (
        <img src={card.image} alt={entry.name} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <figcaption className="flex h-full items-end p-2 text-xs leading-tight">{entry.name}</figcaption>
      )}
      {tap && <button type="button" aria-label={`Show ${entry.name}`} onClick={tap} className="absolute inset-0 cursor-pointer rounded-[10px] border-0 bg-transparent p-0" />}
    </motion.figure>
  );
}

export function DrawSimulator({ deckId, main, side, guides }: { deckId: string; main: ResolvedEntry[]; side: ResolvedEntry[]; guides: SideboardGuide[] }) {
  const [guideId, setGuideId] = useState<string>();
  const guide = playableGuides(guides).find((g) => g.id === guideId);
  const entries = useMemo(() => (guide ? afterSideboarding(main, side, guide) : main), [main, side, guide]);
  const [onPlay, setOnPlay] = useState(true);
  const [state, setState] = useState<DrawState>(() => ({ library: shuffledLibrary(entries), drawn: 7, mulligans: 0, deal: 0 }));

  const shuffle = useCallback(
    (mulligans: number) => setState((s) => ({ library: shuffledLibrary(entries), drawn: 7, mulligans, deal: s.deal + 1 })),
    [entries],
  );
  // Reshuffle when the list changes.
  useEffect(() => shuffle(0), [shuffle]);

  const hand = state.library.slice(0, state.drawn);
  const landsInHand = hand.filter((e) => isLand(e.card)).length;
  const turn = state.drawn - 7 + (onPlay ? 1 : 0);

  return (
    <Panel
      title="Sample hand"
      action={
        <span className="text-[13px] text-muted">
          {`${onPlay ? 'On the play' : 'On the draw'} · ${landsInHand} land${landsInHand === 1 ? '' : 's'}`}
          {state.drawn > 7 && ` · turn ${Math.max(1, turn)}`}
          {state.mulligans > 0 && ` · bottom ${state.mulligans}`}
        </span>
      }
      className="flex-[1_1_520px]"
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2.5">
        <AnimatePresence mode="popLayout">
          {hand.map((e, i) => (
            <HandCard key={`${state.deal}-${i}`} entry={e} index={i} />
          ))}
        </AnimatePresence>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => shuffle(0)}>New hand</Button>
        <Button variant="outline" onClick={() => shuffle(state.mulligans + 1)} disabled={state.mulligans >= 6}>
          Mulligan
        </Button>
        <Button variant="outline" onClick={() => setState((s) => ({ ...s, drawn: s.drawn + 1 }))} disabled={state.drawn >= state.library.length}>
          Draw a card
        </Button>
        <Button variant="ghost" onClick={() => setOnPlay((p) => !p)} aria-pressed={!onPlay}>
          {onPlay ? 'Switch to draw' : 'Switch to play'}
        </Button>
        <GamePicker guides={guides} value={guide?.id} onChange={setGuideId} />
      </div>
      <DrawOdds deckId={deckId} entries={entries} onPlay={onPlay} />
    </Panel>
  );
}
