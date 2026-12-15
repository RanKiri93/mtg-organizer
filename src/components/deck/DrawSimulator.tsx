import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { SideboardGuide } from '../../data/db';
import { afterSideboarding, playableGuides } from '../../lib/guides';
import type { ResolvedEntry } from '../../lib/stats';
import { atLeast, cardsSeenByTurn, countWhere, deckSize, isLand, shuffledLibrary } from '../../lib/stats';
import { Button, Panel, fieldClass, pct } from '../ui';
import { useCardPreview } from '../CardPreview';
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
  const preview = useCardPreview(card?.image);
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
    </motion.figure>
  );
}

export function DrawSimulator({ main, side, guides }: { main: ResolvedEntry[]; side: ResolvedEntry[]; guides: SideboardGuide[] }) {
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
      <Odds entries={entries} onPlay={onPlay} />
    </Panel>
  );
}

function Odds({ entries, onPlay }: { entries: ResolvedEntry[]; onPlay: boolean }) {
  const spells = useMemo(() => entries.filter((e) => e.card && !isLand(e.card)).sort((a, b) => b.quantity - a.quantity), [entries]);
  const [pick, setPick] = useState('');
  const [turn, setTurn] = useState(3);
  const target = spells.find((e) => e.name === pick) ?? spells.find((e) => e.card!.cmc >= 3) ?? spells[0];

  const N = deckSize(entries);
  const lands = countWhere(entries, (e) => isLand(e.card));
  const seen = cardsSeenByTurn(turn, onPlay);
  if (!target || N < 8) return null;

  const figures = [
    { value: atLeast(N, target.quantity, 7), label: `${target.name} in your 7` },
    { value: atLeast(N, target.quantity, seen), label: `${target.name} by turn ${turn}` },
    { value: atLeast(N, lands, seen, Math.min(turn, 7)), label: `${turn} land${turn === 1 ? '' : 's'} by turn ${turn}` },
  ];

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[200px] flex-[2_1_220px]">
          <span className="mb-1.5 block text-[13px] text-muted">Odds for</span>
          <select className={fieldClass} value={target.name} onChange={(e) => setPick(e.target.value)}>
            {spells.map((e) => (
              <option key={e.name} value={e.name}>{`${e.quantity}× ${e.name}`}</option>
            ))}
          </select>
        </label>
        <label className="flex-[1_1_120px]">
          <span className="mb-1.5 block text-[13px] text-muted">By turn</span>
          <select className={fieldClass} value={turn} onChange={(e) => setTurn(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 7].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {figures.map((f) => (
          <div key={f.label} className="border-t border-line pt-2.5">
            <div className="text-[22px] font-semibold">{pct(f.value)}</div>
            <div className="text-[13px] text-muted">{f.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
