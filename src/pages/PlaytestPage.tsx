import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router';
import { LayoutGroup, motion } from 'motion/react';
import { useDeck, useResolvedEntries } from '../data/repo';
import { isLand, primaryType, shuffledLibrary, type ResolvedEntry } from '../lib/stats';
import { Button } from '../components/ui';
import { useCardPreview } from '../components/CardPreview';

type Zone = 'library' | 'hand' | 'battlefield' | 'lands' | 'graveyard' | 'exile';

interface PlayCard {
  uid: string;
  entry: ResolvedEntry;
  zone: Zone;
  tapped: boolean;
}

interface Game {
  cards: PlayCard[];
  turn: number;
  onPlay: boolean;
  mulligans: number;
  /** Cards still to put on the bottom after a London mulligan. */
  toBottom: number;
  landPlayed: boolean;
  life: number;
}

function newGame(entries: ResolvedEntry[], onPlay: boolean, mulligans = 0): Game {
  const lib = shuffledLibrary(entries).map((entry, i) => ({ uid: `${Date.now()}-${i}`, entry, zone: 'library' as Zone, tapped: false }));
  lib.slice(0, 7).forEach((c) => (c.zone = 'hand'));
  return { cards: lib, turn: 1, onPlay, mulligans, toBottom: mulligans, landPlayed: false, life: 20 };
}

const isPermanent = (e: ResolvedEntry) => !['Instant', 'Sorcery'].includes(primaryType(e.card));

function drawOne(g: Game): Game {
  const next = g.cards.find((c) => c.zone === 'library');
  if (!next) return g;
  return { ...g, cards: g.cards.map((c) => (c.uid === next.uid ? { ...c, zone: 'hand' } : c)) };
}

function moveTo(g: Game, uid: string, zone: Zone): Game {
  const card = g.cards.find((c) => c.uid === uid);
  if (!card) return g;
  const playsLand = zone === 'lands' && card.zone === 'hand';
  // Library moves go to the bottom (mulligans), so take the card out and append it.
  const rest = g.cards.filter((c) => c.uid !== uid);
  const moved = { ...card, zone, tapped: false };
  return { ...g, cards: zone === 'library' ? [...rest, moved] : g.cards.map((c) => (c.uid === uid ? moved : c)), landPlayed: g.landPlayed || playsLand };
}

function PlayingCard({ card, onClick, small }: { card: PlayCard; onClick?: () => void; small?: boolean }) {
  const preview = useCardPreview(card.entry.card?.image);
  const onDragStart = (e: DragEvent) => e.dataTransfer.setData('text/plain', card.uid);
  return (
    <motion.button
      type="button"
      layoutId={card.uid}
      draggable
      onDragStart={onDragStart as never}
      onClick={onClick}
      animate={{ rotate: card.tapped ? 90 : 0 }}
      transition={{ type: 'spring', stiffness: 300, damping: 26 }}
      aria-label={`${card.entry.name}${card.tapped ? ', tapped' : ''}`}
      className={`relative shrink-0 cursor-pointer overflow-hidden rounded-[7%] border-0 bg-raised p-0 shadow-[0_6px_18px_rgba(0,0,0,0.5)] ${small ? 'w-[72px]' : 'w-[104px] sm:w-[124px]'} aspect-[63/88] ${card.tapped ? 'mx-5' : ''}`}
      {...preview}
    >
      {card.entry.card?.image ? (
        <img src={card.entry.card.image} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <span className="block p-2 text-left text-xs text-bone">{card.entry.name}</span>
      )}
    </motion.button>
  );
}

function ZoneBox({ title, zone, count, children, onDropCard, className = '' }: { title: string; zone: Zone; count?: number; children: React.ReactNode; onDropCard: (uid: string, zone: Zone) => void; className?: string }) {
  const [over, setOver] = useState(false);
  return (
    <section
      aria-label={title}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const uid = e.dataTransfer.getData('text/plain');
        if (uid) onDropCard(uid, zone);
      }}
      className={`min-w-0 rounded-[var(--radius-panel)] border border-dashed p-3 transition-colors ${over ? 'border-bone bg-raised/60' : 'border-line bg-panel'} ${className}`}
    >
      <div className="mb-2 text-[13px] text-muted">{count === undefined ? title : `${title} · ${count}`}</div>
      <div className="flex min-h-[90px] flex-wrap items-center gap-2">{children}</div>
    </section>
  );
}

export function PlaytestPage() {
  const { id } = useParams();
  const deck = useDeck(id);
  const resolved = useResolvedEntries(deck?.main ?? undefined).entries;
  const entries = useMemo(() => resolved?.filter((e) => e.quantity > 0), [resolved]);
  const [game, setGame] = useState<Game | null>(null);

  useEffect(() => {
    if (entries && !game) setGame(newGame(entries, true));
  }, [entries, game]);

  const drop = useCallback((uid: string, zone: Zone) => setGame((g) => g && moveTo(g, uid, zone)), []);

  if (!deck || !game || !entries) return <p className="text-muted">Shuffling…</p>;

  const zone = (z: Zone) => game.cards.filter((c) => c.zone === z);
  const library = zone('library');
  const untappedLands = zone('lands').filter((c) => !c.tapped).length;

  const playFromHand = (c: PlayCard) => {
    if (game.toBottom > 0) {
      setGame({ ...moveTo(game, c.uid, 'library'), toBottom: game.toBottom - 1 });
      return;
    }
    const target: Zone = isLand(c.entry.card) ? 'lands' : isPermanent(c.entry) ? 'battlefield' : 'graveyard';
    setGame(moveTo(game, c.uid, target));
  };
  const toggleTap = (c: PlayCard) => setGame({ ...game, cards: game.cards.map((x) => (x.uid === c.uid ? { ...x, tapped: !x.tapped } : x)) });
  const nextTurn = () =>
    setGame((g) => g && drawOne({ ...g, turn: g.turn + 1, landPlayed: false, cards: g.cards.map((c) => ({ ...c, tapped: false })) }));

  return (
    <LayoutGroup>
      <div className="flex flex-col gap-4">
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link to={`/decks/${deck.id}`} className="text-[15px] text-soft">
              ← {deck.name}
            </Link>
            <h1 className="m-0 mt-1 font-display text-[clamp(36px,6vw,64px)] font-extrabold leading-none tracking-tight">Goldfish</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={nextTurn} disabled={game.toBottom > 0}>
              Next turn
            </Button>
            <Button variant="outline" onClick={() => setGame(drawOne(game))} disabled={!library.length}>
              Draw
            </Button>
            <Button variant="outline" onClick={() => setGame(newGame(entries, game.onPlay, game.mulligans + 1))} disabled={game.turn > 1 || game.mulligans >= 6}>
              Mulligan
            </Button>
            <Button variant="ghost" onClick={() => setGame(newGame(entries, !game.onPlay))}>
              {game.onPlay ? 'New game on the draw' : 'New game on the play'}
            </Button>
            <Button variant="ghost" onClick={() => setGame(newGame(entries, game.onPlay))}>
              Restart
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            ['Turn', `${game.turn} · ${game.onPlay ? 'play' : 'draw'}`],
            ['Untapped lands', untappedLands],
            ['Graveyard', zone('graveyard').length],
            ['Library', library.length],
            ['Opponent life', game.life],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl bg-panel px-4 py-3">
              <div className="text-[12px] text-muted">{label}</div>
              <div className="font-display text-2xl font-extrabold">{value}</div>
            </div>
          ))}
        </div>

        {game.toBottom > 0 && (
          <p role="status" className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
            {`Mulligan to ${7 - game.mulligans}: click ${game.toBottom} card${game.toBottom === 1 ? '' : 's'} in your hand to put on the bottom.`}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3">
            <ZoneBox title="Battlefield" zone="battlefield" onDropCard={drop} className="min-h-[180px]">
              {zone('battlefield').map((c) => (
                <PlayingCard key={c.uid} card={c} onClick={() => toggleTap(c)} />
              ))}
            </ZoneBox>
            <ZoneBox title={`Lands${game.landPlayed ? ' · land played this turn' : ''}`} zone="lands" onDropCard={drop}>
              {zone('lands').map((c) => (
                <PlayingCard key={c.uid} card={c} small onClick={() => toggleTap(c)} />
              ))}
            </ZoneBox>
          </div>
          <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-3">
            <ZoneBox title="Graveyard" zone="graveyard" count={zone('graveyard').length} onDropCard={drop}>
              {zone('graveyard').map((c) => (
                <PlayingCard key={c.uid} card={c} small onClick={() => drop(c.uid, 'exile')} />
              ))}
            </ZoneBox>
            <ZoneBox title="Exile" zone="exile" count={zone('exile').length} onDropCard={drop}>
              {zone('exile').map((c) => (
                <PlayingCard key={c.uid} card={c} small onClick={() => drop(c.uid, 'graveyard')} />
              ))}
            </ZoneBox>
            <div className="flex flex-wrap items-center gap-1 rounded-2xl bg-panel px-4 py-3 text-sm">
              <span className="mr-auto text-muted">Opponent life</span>
              <Button variant="ghost" className="min-h-9 px-3" onClick={() => setGame({ ...game, life: game.life - 1 })} aria-label="Lose 1 life">
                −1
              </Button>
              <Button variant="ghost" className="min-h-9 px-3" onClick={() => setGame({ ...game, life: game.life - 3 })} aria-label="Lose 3 life">
                −3
              </Button>
              <Button variant="ghost" className="min-h-9 px-3" onClick={() => setGame({ ...game, life: game.life + 1 })} aria-label="Gain 1 life">
                +1
              </Button>
            </div>
          </div>
        </div>

        <ZoneBox title="Hand" zone="hand" count={zone('hand').length} onDropCard={drop}>
          {zone('hand').map((c) => (
            <PlayingCard key={c.uid} card={c} onClick={() => playFromHand(c)} />
          ))}
        </ZoneBox>
        <p className="m-0 text-[13px] text-muted">
          Click a card in hand to play it (lands to the land row, instants and sorceries to the graveyard). Click a permanent to tap or untap it, a graveyard card to exile it (delve). Drag cards between
          any zones.
        </p>
      </div>
    </LayoutGroup>
  );
}
