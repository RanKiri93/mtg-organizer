// Solo playtest ("goldfish"): your deck on a board with no opponent, where
// you move cards freely. Click a card for its usual move, or open its menu
// (the ⋯ button, or right-click) for every move, flipping and counters.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { LayoutGroup, motion } from 'motion/react';
import { useDeck, useResolvedEntries } from '../data/repo';
import { useDeckTokens } from '../data/tokens';
import { GamePicker } from '../components/deck/GamePicker';
import { afterSideboarding, fixGuide, playableGuides } from '../lib/guides';
import { isLand, primaryType, type ResolvedEntry } from '../lib/stats';
import {
  arrangeTop,
  canMutate,
  createToken,
  createTokenCards,
  draw,
  hasBack,
  inZone,
  library,
  makeTop,
  mill,
  moveTo,
  mutate,
  mutateTargets,
  newGame,
  nextTurn,
  pieces,
  shuffle,
  splitOff,
  tutor,
  update,
  type Destination,
  type Game,
  type PlayCard,
  type Zone,
} from '../lib/playtest';
import { loadPlaytest, playsList, storePlaytest, type KeptPlaytest } from '../lib/keptPlaytest';
import { Button, fieldClass } from '../components/ui';
import { tokenLabel, type DeckToken } from '../lib/tokens';
import { PreviewName, useCardPreview } from '../components/CardPreview';

const isPermanent = (e: ResolvedEntry) => !['Instant', 'Sorcery'].includes(primaryType(e.card));
/** Where a card goes when it's played. */
const playZone = (e: ResolvedEntry): Zone => (isLand(e.card) ? 'lands' : isPermanent(e) ? 'battlefield' : 'graveyard');

const ZONE_NAMES: Record<Zone, string> = { library: 'Library', hand: 'Hand', battlefield: 'Battlefield', lands: 'Lands', graveyard: 'Graveyard', exile: 'Exile' };
const small = 'min-h-9 px-3 text-[13px]';

function CardFace({ card }: { card: PlayCard }) {
  const c = card.entry.card;
  if (card.flipped && !hasBack(card))
    return (
      <span className="grid h-full w-full place-items-center bg-[repeating-linear-gradient(45deg,#3a2a1c_0_6px,#2a1d12_6px_12px)] text-[11px] font-semibold text-soft" aria-hidden="true">
        Face down
      </span>
    );
  const src = card.flipped ? c?.backImage : c?.image;
  return src ? (
    <img src={src} alt="" draggable={false} className="h-full w-full object-cover" />
  ) : (
    <span className={`block h-full p-2 text-left text-xs ${card.token ? 'bg-line text-bone' : 'text-bone'}`}>
      {card.token && <span className="mb-1 block text-[10px] uppercase tracking-wide text-muted">Token</span>}
      {card.entry.name}
    </span>
  );
}

function PlayingCard({ card, onClick, onMenu, size = 'md' }: { card: PlayCard; onClick?: () => void; onMenu: () => void; size?: 'sm' | 'md' }) {
  const preview = useCardPreview(card.flipped ? card.entry.card?.backImage : card.entry.card?.image);
  const onDragStart = (e: DragEvent) => e.dataTransfer.setData('text/plain', card.uid);
  const name = card.flipped && !hasBack(card) ? 'Face-down card' : card.entry.name;
  const under = card.merged?.length ?? 0;
  return (
    <motion.div layoutId={card.uid} className={`relative shrink-0 ${card.tapped ? 'mx-5' : ''}`} style={under ? { marginTop: Math.min(under, 3) * 6 } : undefined}>
      {/* A mutated pile: the cards under it peek out above. */}
      {Array.from({ length: Math.min(under, 3) }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="absolute inset-0 rounded-[7%] border border-line bg-raised shadow"
          style={{ transform: `translateY(${-(Math.min(under, 3) - i) * 6}px) rotate(${card.tapped ? 90 : 0}deg)` }}
        />
      ))}
      <motion.button
        type="button"
        draggable
        onDragStart={onDragStart as never}
        onClick={onClick}
        onContextMenu={(e) => {
          e.preventDefault();
          onMenu();
        }}
        animate={{ rotate: card.tapped ? 90 : 0 }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        aria-label={`${name}${under ? `, mutated with ${card.merged!.map((c) => c.entry.name).join(', ')}` : ''}${card.tapped ? ', tapped' : ''}${card.counters ? `, ${card.counters} counters` : ''}`}
        className={`relative block cursor-pointer overflow-hidden rounded-[7%] border-0 bg-raised p-0 shadow-[0_6px_18px_rgba(0,0,0,0.5)] ${size === 'sm' ? 'w-[72px]' : 'w-[104px] sm:w-[124px]'} aspect-[63/88]`}
        {...preview}
      >
        <CardFace card={card} />
        {under > 0 && <span className="absolute left-1.5 top-1.5 rounded-full bg-ink/90 px-1.5 py-0.5 text-[11px] font-bold text-bone">{`Mutated ×${under}`}</span>}
        {card.counters !== 0 && (
          <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-ink/90 px-2 py-0.5 text-[12px] font-bold text-bone">{card.counters > 0 ? `+${card.counters}` : card.counters}</span>
        )}
      </motion.button>
      <button
        type="button"
        onClick={onMenu}
        aria-label={`More for ${name}`}
        title="Move, flip, counters"
        className="absolute -right-1.5 -top-1.5 grid size-7 cursor-pointer place-items-center rounded-full border border-line bg-ink/90 p-0 text-[14px] leading-none text-bone shadow hover:bg-raised"
      >
        ⋯
      </button>
    </motion.div>
  );
}

function ZoneBox({ title, zone, count, children, onDropCard, className = '', actions }: { title: string; zone: Zone; count?: number; children: ReactNode; onDropCard: (uid: string, zone: Zone) => void; className?: string; actions?: ReactNode }) {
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
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] text-muted">{count === undefined ? title : `${title} · ${count}`}</span>
        {actions}
      </div>
      <div className="flex min-h-[90px] flex-wrap items-center gap-2 pt-1.5">{children}</div>
    </section>
  );
}

function Life({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="rounded-2xl bg-panel px-4 py-3">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="flex items-center gap-1">
        <span className={`mr-auto font-display text-2xl font-extrabold ${value <= 0 ? 'text-minus' : ''}`}>{value}</span>
        {[-5, -1, 1, 5].map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => onChange(value + d)}
            aria-label={`${label}: ${d > 0 ? 'gain' : 'lose'} ${Math.abs(d)}`}
            className="min-h-8 min-w-8 cursor-pointer rounded-full border-0 bg-raised px-1.5 text-[12px] text-bone hover:bg-line"
          >
            {d > 0 ? `+${d}` : `−${-d}`}
          </button>
        ))}
      </div>
    </div>
  );
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      aria-label={title}
      className={`m-auto max-h-[90dvh] ${wide ? 'w-[min(820px,calc(100vw-24px))]' : 'w-[min(560px,calc(100vw-24px))]'} overflow-y-auto rounded-[var(--radius-hero)] border border-line bg-panel p-0 text-bone shadow-2xl backdrop:bg-ink/70 backdrop:backdrop-blur-sm`}
    >
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 className="m-0 font-display text-[24px] font-extrabold tracking-tight">{title}</h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-raised text-bone hover:bg-line">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Search the library: pick a card and where it goes; the library is shuffled after, if ticked. */
function SearchDialog({ game, onPick, onClose }: { game: Game; onPick: (uid: string, zone: Zone, shuffle: boolean) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [shuffleAfter, setShuffleAfter] = useState(true);
  const groups = useMemo(() => {
    const m = new Map<string, PlayCard[]>();
    for (const c of library(game)) m.set(c.entry.name, [...(m.get(c.entry.name) ?? []), c]);
    return [...m].sort(([a], [b]) => a.localeCompare(b));
  }, [game]);
  const needle = q.trim().toLowerCase();
  const shown = groups.filter(([name, cs]) => !needle || name.toLowerCase().includes(needle) || (cs[0].entry.card?.typeLine ?? '').toLowerCase().includes(needle));
  const pick = (c: PlayCard, zone: Zone) => {
    onPick(c.uid, zone, shuffleAfter);
    onClose();
  };
  return (
    <Modal title="Search your library" onClose={onClose}>
      <input className={fieldClass} placeholder="Card name or type, e.g. Forest or creature" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Filter the library" />
      <label className="flex cursor-pointer items-center gap-2 text-[14px] text-soft">
        <input type="checkbox" checked={shuffleAfter} onChange={(e) => setShuffleAfter(e.target.checked)} />
        Shuffle the library afterwards
      </label>
      <ul className="m-0 flex list-none flex-col p-0">
        {shown.map(([name, cs]) => {
          const c = cs[0];
          return (
            <li key={name} className="flex flex-wrap items-center gap-2 border-b border-raised py-2">
              <span className="mr-auto min-w-0 flex-[1_1_180px]">
                <span className="text-[15px]">{name}</span>
                <span className="ml-2 text-[12px] text-muted">{`${cs.length} left · ${c.entry.card?.typeLine ?? ''}`}</span>
              </span>
              <Button variant="outline" className={small} onClick={() => pick(c, 'hand')}>
                Hand
              </Button>
              <Button variant="outline" className={small} onClick={() => pick(c, isLand(c.entry.card) ? 'lands' : 'battlefield')}>
                Battlefield
              </Button>
              <Button variant="ghost" className={small} onClick={() => pick(c, 'graveyard')}>
                Graveyard
              </Button>
              <Button variant="ghost" className={small} onClick={() => pick(c, 'library')} title="Shuffle (if ticked), then put it on top">
                On top
              </Button>
            </li>
          );
        })}
        {!shown.length && <li className="py-2 text-muted">{groups.length ? 'Nothing matches.' : 'Your library is empty.'}</li>}
      </ul>
    </Modal>
  );
}

const DESTS: [Destination, string][] = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['graveyard', 'Graveyard'],
  ['hand', 'Hand'],
  ['exile', 'Exile'],
];

/** Look at the top cards (scry, surveil, impulse draw…): send each one somewhere and order the ones left on top. */
function TopDialog({ cards, onDone, onClose }: { cards: PlayCard[]; onDone: (plan: { uid: string; to: Destination }[]) => void; onClose: () => void }) {
  const [plan, setPlan] = useState(() => cards.map((c) => ({ uid: c.uid, to: 'top' as Destination })));
  const byId = new Map(cards.map((c) => [c.uid, c]));
  const move = (i: number, d: -1 | 1) =>
    setPlan((p) => {
      const j = i + d;
      if (j < 0 || j >= p.length) return p;
      const next = [...p];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  return (
    <Modal title={`Top ${cards.length} of your library`} onClose={onClose} wide>
      <p className="m-0 text-[13px] text-muted">First in the list is the top card. Cards you leave on top stay in this order; cards sent to the bottom go in this order too.</p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {plan.map((p, i) => {
          const c = byId.get(p.uid)!;
          return (
            <li key={p.uid} className="flex flex-wrap items-center gap-3 rounded-xl bg-ink p-2">
              <div className="w-[56px] shrink-0 overflow-hidden rounded-[7%] aspect-[63/88] bg-raised">
                <CardFace card={c} />
              </div>
              <span className="mr-auto min-w-0 flex-[1_1_140px] text-[15px]">{c.entry.name}</span>
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={`Where ${c.entry.name} goes`}>
                {DESTS.map(([to, label]) => (
                  <button
                    key={to}
                    type="button"
                    role="radio"
                    aria-checked={p.to === to}
                    onClick={() => setPlan((ps) => ps.map((x) => (x.uid === p.uid ? { ...x, to } : x)))}
                    className={`min-h-9 cursor-pointer rounded-full border px-3 text-[13px] ${p.to === to ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex gap-1">
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="size-9 cursor-pointer rounded-full border-0 bg-raised text-bone disabled:opacity-40">
                  ↑
                </button>
                <button type="button" aria-label="Move down" disabled={i === plan.length - 1} onClick={() => move(i, 1)} className="size-9 cursor-pointer rounded-full border-0 bg-raised text-bone disabled:opacity-40">
                  ↓
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <Button
        className="self-start"
        onClick={() => {
          onDone(plan);
          onClose();
        }}
      >
        Done
      </Button>
    </Modal>
  );
}

/** The tokens your deck makes, as pictures to tap, and a form for anything else. */
function TokenDialog({ tokens, onPick, onMake, onClose }: { tokens: DeckToken[]; onPick: (token: DeckToken, count: number) => void; onMake: (name: string, pt: string, count: number) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [pt, setPt] = useState('');
  const [count, setCount] = useState(1);
  return (
    <Modal title="Create tokens" onClose={onClose}>
      <label className="flex items-center gap-3 text-[14px] text-soft">
        How many
        <input className={`${fieldClass} max-w-24`} type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
      </label>
      {tokens.length > 0 && (
        <section aria-label="Tokens your deck makes">
          <h3 className="m-0 mb-2 text-[14px] font-semibold">Your deck makes</h3>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3 p-0">
            {tokens.map((t) => (
              <li key={t.card.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(t, count);
                    onClose();
                  }}
                  className="flex w-full cursor-pointer flex-col gap-1.5 rounded-xl border-0 bg-ink p-2 text-left text-bone hover:bg-raised"
                >
                  {t.card.image && <img src={t.card.image} alt="" className="aspect-[63/88] w-full rounded-[7%] bg-raised object-cover" />}
                  <span className="text-[13px] font-semibold leading-tight">{tokenLabel(t.card)}</span>
                  <span className="text-[12px] leading-tight text-muted">{t.makers.join(', ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onMake(name.trim(), pt.trim(), count);
          onClose();
        }}
      >
        {tokens.length > 0 && <h3 className="m-0 text-[14px] font-semibold">Something else</h3>}
        <label className="flex flex-col gap-1 text-[14px] text-soft">
          Name
          <input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Goblin, Treasure, Clue…" autoFocus={!tokens.length} />
        </label>
        <label className="flex flex-col gap-1 text-[14px] text-soft">
          Power/toughness (optional)
          <input className={fieldClass} value={pt} onChange={(e) => setPt(e.target.value)} placeholder="1/1" />
        </label>
        <Button type="submit" className="self-start" disabled={!name.trim()}>
          Create
        </Button>
      </form>
    </Modal>
  );
}

/** Every move for one card: fixed at the bottom so it works the same on a phone. */
function CardSheet({ card, game, tokens, act, onClose }: { card: PlayCard; game: Game; tokens: DeckToken[]; act: (f: (g: Game) => Game) => void; onClose: () => void }) {
  const inPlay = card.zone === 'battlefield' || card.zone === 'lands';
  const [choosing, setChoosing] = useState(false);
  const targets = mutateTargets(game, card.uid);
  const pile = pieces(card);
  // What this card makes, or any card in its mutated pile.
  const makes = tokens.filter((t) => pile.some((c) => !c.token && t.makers.includes(c.entry.name)));
  const to = (zone: Zone, where?: 'top' | 'bottom') => {
    act((g) => moveTo(g, card.uid, zone, where));
    onClose();
  };
  const flipLabel = hasBack(card) ? (card.flipped ? 'Front face' : 'Transform') : card.flipped ? 'Turn face up' : 'Face down';
  const dests: [Zone, string, ('top' | 'bottom')?][] = [
    ['hand', 'Hand'],
    [isLand(card.entry.card) ? 'lands' : 'battlefield', 'Battlefield'],
    ...(isLand(card.entry.card) ? [] : ([['lands', 'Land row']] as [Zone, string][])),
    ['graveyard', 'Graveyard'],
    ['exile', 'Exile'],
    ['library', 'Library top', 'top'],
    ['library', 'Library bottom', 'bottom'],
  ];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-label={`${card.entry.name}: moves`} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-panel/95 px-4 py-3 shadow-[0_-12px_32px_rgba(0,0,0,0.45)] backdrop-blur-md">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className="truncate font-semibold">
            <PreviewName name={card.entry.name} card={card.entry.card} className="font-semibold pointer-coarse:underline pointer-coarse:decoration-dotted pointer-coarse:underline-offset-4" />
            <span className="ml-2 text-[13px] font-normal text-muted">{`${card.token ? 'Token · ' : ''}${ZONE_NAMES[card.zone]}`}</span>
          </span>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-raised text-bone hover:bg-line">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        {choosing ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] text-muted">Mutate onto</span>
            {targets.map((t) => (
              <span key={t.uid} className="flex items-center gap-1 rounded-full bg-ink py-1 pl-3 pr-1 text-[13px]">
                {t.entry.name}
                {(['over', 'under'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => {
                      act((g) => mutate(g, card.uid, t.uid, side));
                      onClose();
                    }}
                    className="min-h-8 cursor-pointer rounded-full border-0 bg-raised px-3 text-bone hover:bg-line"
                  >
                    {side === 'over' ? 'Over' : 'Under'}
                  </button>
                ))}
              </span>
            ))}
            {!targets.length && <span className="text-[13px] text-soft">You have no non-Human creature to mutate onto.</span>}
            <Button variant="ghost" className={small} onClick={() => setChoosing(false)}>
              Back
            </Button>
          </div>
        ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {canMutate(card) && (
            <Button variant="outline" className={small} onClick={() => setChoosing(true)} title="Put it over or under one of your non-Human creatures; they become one creature">
              Mutate onto…
            </Button>
          )}
          {inPlay && (
            <Button variant="outline" className={small} onClick={() => act((g) => update(g, card.uid, { tapped: !card.tapped }))}>
              {card.tapped ? 'Untap' : 'Tap'}
            </Button>
          )}
          <Button variant="outline" className={small} onClick={() => act((g) => update(g, card.uid, { flipped: !card.flipped }))}>
            {flipLabel}
          </Button>
          {inPlay && (
            <span className="flex items-center gap-1 rounded-full bg-ink px-1.5 py-1 text-[13px]">
              <button type="button" aria-label="Remove a counter" onClick={() => act((g) => update(g, card.uid, { counters: card.counters - 1 }))} className="size-7 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line">
                −
              </button>
              <span className="min-w-16 text-center tabular-nums">{`${card.counters} counter${Math.abs(card.counters) === 1 ? '' : 's'}`}</span>
              <button type="button" aria-label="Add a counter" onClick={() => act((g) => update(g, card.uid, { counters: card.counters + 1 }))} className="size-7 cursor-pointer rounded-full border-0 bg-raised text-bone hover:bg-line">
                +
              </button>
            </span>
          )}
          {makes.map((t) => (
            <Button key={t.card.id} variant="outline" className={small} onClick={() => act((g) => createTokenCards(g, t.card))}>
              {`Create ${tokenLabel(t.card)}`}
            </Button>
          ))}
          <span className="mx-1 text-[13px] text-muted">Move to</span>
          {dests
            .filter(([z, , where]) => z !== card.zone || where)
            .map(([z, label, where]) => (
              <Button key={label} variant="ghost" className={small} onClick={() => to(z, where)}>
                {label}
              </Button>
            ))}
        </div>
        )}
        {pile.length > 1 && !choosing && (
          <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="text-muted">{`Mutated pile (${pile.length} cards, top first; moving it moves them all):`}</span>
            {pile.map((c, i) => (
              <span key={c.uid} className="flex items-center gap-1 rounded-full bg-ink py-1 pl-3 pr-1">
                {c.entry.name}
                {i === 0 ? (
                  <span className="px-2 text-muted">top</span>
                ) : (
                  <>
                    <button type="button" onClick={() => act((g) => makeTop(g, card.uid, i))} className="min-h-8 cursor-pointer rounded-full border-0 bg-raised px-3 text-bone hover:bg-line">
                      Make top
                    </button>
                    <button type="button" onClick={() => act((g) => splitOff(g, card.uid, i))} className="min-h-8 cursor-pointer rounded-full border-0 bg-raised px-3 text-bone hover:bg-line" title="Take it out of the pile, onto the battlefield by itself">
                      Split off
                    </button>
                  </>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

type Dialog = { kind: 'search' } | { kind: 'top'; uids: string[] } | { kind: 'token' } | null;

export function PlaytestPage() {
  const { id } = useParams();
  return <Board key={id} id={id} />;
}

interface BoardState {
  game: Game | null;
  /** Every earlier state, for undo: also the games before a restart. */
  past: Game[];
  /** Worth keeping when the page closes: false for a hand just dealt on opening the page. */
  keep: boolean;
  /** Nothing has been done yet since a kept game was brought back. */
  resumed?: boolean;
}

function Board({ id }: { id: string | undefined }) {
  const deck = useDeck(id);
  const main = useResolvedEntries(deck?.main).entries;
  const side = useResolvedEntries(deck?.side).entries;
  const [state, setState] = useState<BoardState>({ game: null, past: [], keep: false });
  const game = state.game;
  // ?plan= picks the sideboard plan to open with; after that the game knows its own.
  const [params, setParams] = useSearchParams();
  const entriesFor = (planId: string | null | undefined) => {
    if (!main || !side) return undefined;
    const plan = playableGuides(deck?.sideboardGuides ?? []).find((g) => g.id === planId);
    return { plan, entries: (plan ? afterSideboarding(main, side, plan) : main).filter((e) => e.quantity > 0) };
  };
  const asked = params.get('plan') ?? undefined;
  const planId = game ? game.plan : asked;
  const current = useMemo(() => entriesFor(planId), [main, side, deck, planId]);
  const entries = current?.entries;
  const tokens = useDeckTokens(entries);
  const [selected, setSelected] = useState<string>();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [lookN, setLookN] = useState(3);

  const act = useCallback((f: (g: Game) => Game) => setState((s) => (s.game ? { game: f(s.game), past: [...s.past.slice(-99), s.game], keep: true } : s)), []);
  // A new game is a step like any other, so a mistaken Restart can be undone.
  const deal = (next: ReturnType<typeof entriesFor>, onPlay: boolean, mulligans = 0) => {
    if (!next) return;
    const dealt: Game = { ...newGame(next.entries, onPlay, mulligans), plan: next.plan?.id };
    act(() => dealt);
    setSelected(undefined);
  };
  const undo = useCallback(() => setState((s) => (s.past.length ? { game: s.past.at(-1)!, past: s.past.slice(0, -1), keep: true } : s)), []);

  useEffect(() => {
    if (!id || !current || game) return;
    const kept = loadPlaytest(id);
    // After a change to the list you want to try the new one, so the old game is let go.
    const usable: KeptPlaytest | undefined = kept && playsList(kept.game, entriesFor(kept.game.plan)!.entries) ? kept : undefined;
    const plan = current.plan?.id;
    if (usable && (!plan || usable.game.plan === plan)) setState({ ...usable, keep: true, resumed: true });
    // Opened to try another sideboard plan: the game that was going is one Undo away.
    else setState({ game: { ...newGame(current.entries, true), plan }, past: usable ? [...usable.past, usable.game] : [], keep: !!usable });
  }, [id, current, game]);

  useEffect(() => {
    if (id && state.game && state.keep) storePlaytest(id, { game: state.game, past: state.past });
  }, [id, state]);

  // The address follows the game, so a reload opens the same one.
  const playing = game?.plan;
  useEffect(() => {
    if (game && playing !== asked) setParams(playing ? { plan: playing } : {}, { replace: true });
  }, [!game, playing, asked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo]);

  const drop = useCallback((uid: string, zone: Zone) => act((g) => moveTo(g, uid, zone)), [act]);
  const closeSheet = useCallback(() => setSelected(undefined), []);

  if (!deck || !game || !current || !entries) return <p className="text-muted">Shuffling…</p>;

  const plan = current.plan && fixGuide(current.plan, deck.main, deck.side);
  const size = entries.reduce((n, e) => n + e.quantity, 0);
  const mainSize = deck.main.reduce((n, e) => n + e.quantity, 0);
  const swaps = (lines: { name: string; quantity: number }[]) => lines.map((l) => `${l.quantity} ${l.name}`).join(', ') || 'nothing';

  const zone = (z: Zone) => inZone(game, z);
  const lib = library(game);
  const selectedCard = game.cards.find((c) => c.uid === selected && c.zone !== 'library');

  const playFromHand = (c: PlayCard) => {
    if (game.toBottom > 0) act((g) => ({ ...moveTo(g, c.uid, 'library', 'bottom'), toBottom: g.toBottom - 1 }));
    else act((g) => moveTo(g, c.uid, playZone(c.entry)));
  };
  const toggleTap = (c: PlayCard) => act((g) => update(g, c.uid, { tapped: !c.tapped }));
  const card = (c: PlayCard, onClick: () => void, size?: 'sm') => <PlayingCard key={c.uid} card={c} size={size} onClick={onClick} onMenu={() => setSelected(c.uid)} />;

  return (
    <LayoutGroup>
      <div className={`flex flex-col gap-4 ${selectedCard ? 'pb-40' : ''}`}>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link to={`/decks/${deck.id}`} className="text-[15px] text-soft">
              ← {deck.name}
            </Link>
            <h1 className="m-0 mt-1 font-display text-[clamp(36px,6vw,64px)] font-extrabold leading-none tracking-tight">Goldfish</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => act(nextTurn)} disabled={game.toBottom > 0}>
              {game.drawFirst ? 'Draw for turn 1' : 'Next turn'}
            </Button>
            <Button variant="outline" onClick={() => act((g) => (g.drawFirst ? nextTurn(g) : draw(g)))} disabled={!lib.length || game.toBottom > 0}>
              Draw
            </Button>
            <Button variant="outline" onClick={() => deal(current, game.onPlay, game.mulligans + 1)} disabled={game.turn > 1 || (!game.onPlay && !game.drawFirst) || game.mulligans >= 6}>
              Mulligan
            </Button>
            <Button variant="outline" onClick={undo} disabled={!state.past.length} title="Undo (Ctrl+Z)">
              Undo
            </Button>
            <Button variant="ghost" onClick={() => deal(current, !game.onPlay)}>
              {game.onPlay ? 'New game on the draw' : 'New game on the play'}
            </Button>
            <Button variant="ghost" onClick={() => deal(current, game.onPlay)}>
              Restart
            </Button>
            <GamePicker guides={deck.sideboardGuides} value={plan?.id} onChange={(planId) => deal(entriesFor(planId), game.onPlay)} />
          </div>
        </div>

        {state.resumed && (
          <p role="status" className="m-0 text-sm text-soft">
            Your last game with this deck is still here. Restart deals a new hand.
          </p>
        )}

        {plan && (
          <p className="m-0 text-sm text-soft">
            {`Sideboarded vs ${plan.opponent}: `}
            <span className="text-plus">{`in ${swaps(plan.in)}`}</span>
            {' · '}
            <span className="text-minus">{`out ${swaps(plan.out)}`}</span>
            {size !== mainSize && <span className="text-warn">{` · This plan leaves you with ${size} cards instead of ${mainSize}.`}</span>}
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl bg-panel px-4 py-3">
            <div className="text-[12px] text-muted">Turn</div>
            <div className="font-display text-2xl font-extrabold">{`${game.turn} · ${game.onPlay ? 'play' : 'draw'}`}</div>
          </div>
          <div className="rounded-2xl bg-panel px-4 py-3">
            <div className="text-[12px] text-muted">Untapped lands</div>
            <div className="font-display text-2xl font-extrabold">{zone('lands').filter((c) => !c.tapped).length}</div>
          </div>
          <Life label="Your life" value={game.life} onChange={(life) => act((g) => ({ ...g, life }))} />
          <Life label="Opponent life" value={game.opponentLife} onChange={(opponentLife) => act((g) => ({ ...g, opponentLife }))} />
        </div>

        {game.toBottom > 0 && (
          <p role="status" className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
            {`Mulligan to ${7 - game.mulligans}: click ${game.toBottom} card${game.toBottom === 1 ? '' : 's'} in your hand to put on the bottom.`}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3">
            <ZoneBox
              title="Battlefield"
              zone="battlefield"
              onDropCard={drop}
              className="min-h-[180px]"
              actions={
                <Button variant="ghost" className={small} onClick={() => setDialog({ kind: 'token' })}>
                  Create token
                </Button>
              }
            >
              {zone('battlefield').map((c) => card(c, () => toggleTap(c)))}
            </ZoneBox>
            <ZoneBox title={`Lands${game.landPlayed ? ' · land played this turn' : ''}`} zone="lands" onDropCard={drop}>
              {zone('lands').map((c) => card(c, () => toggleTap(c), 'sm'))}
            </ZoneBox>
          </div>
          <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-3">
            <ZoneBox title="Library" zone="library" count={lib.length} onDropCard={drop}>
              <div className="flex flex-wrap gap-1.5">
                <Button variant="outline" className={small} onClick={() => setDialog({ kind: 'search' })} disabled={!lib.length}>
                  Search
                </Button>
                <span className="flex items-center gap-1">
                  <Button variant="outline" className={small} onClick={() => setDialog({ kind: 'top', uids: lib.slice(0, lookN).map((c) => c.uid) })} disabled={!lib.length}>
                    {`Look at top ${lookN}`}
                  </Button>
                  <select aria-label="How many cards to look at" value={lookN} onChange={(e) => setLookN(Number(e.target.value))} className="min-h-9 rounded-full border border-line bg-ink px-2 text-[13px] text-bone">
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </span>
                <Button variant="ghost" className={small} onClick={() => act((g) => shuffle(g))} disabled={lib.length < 2}>
                  Shuffle
                </Button>
                <Button variant="ghost" className={small} onClick={() => act((g) => mill(g))} disabled={!lib.length}>
                  Mill 1
                </Button>
              </div>
            </ZoneBox>
            <ZoneBox title="Graveyard" zone="graveyard" count={zone('graveyard').length} onDropCard={drop}>
              {zone('graveyard').map((c) => card(c, () => drop(c.uid, 'exile'), 'sm'))}
            </ZoneBox>
            <ZoneBox title="Exile" zone="exile" count={zone('exile').length} onDropCard={drop}>
              {zone('exile').map((c) => card(c, () => drop(c.uid, 'graveyard'), 'sm'))}
            </ZoneBox>
          </div>
        </div>

        <ZoneBox title="Hand" zone="hand" count={zone('hand').length} onDropCard={drop}>
          {zone('hand').map((c) => card(c, () => playFromHand(c)))}
        </ZoneBox>
        <p className="m-0 text-[13px] text-muted">
          Click a card in hand to play it (lands to the land row, instants and sorceries to the graveyard). Click a permanent to tap or untap it, a graveyard card to exile it. For anything else (moving to
          any zone or the top or bottom of the library, transforming, face down, counters, mutating) use the ⋯ button or right-click. Drag cards between zones; dropping on the library puts a card on top.
        </p>
      </div>

      {selectedCard && <CardSheet key={selectedCard.uid} card={selectedCard} game={game} tokens={tokens} act={act} onClose={closeSheet} />}
      {dialog?.kind === 'search' && <SearchDialog game={game} onPick={(uid, z, sh) => act((g) => tutor(g, uid, z, { shuffle: sh }))} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'top' && (
        <TopDialog cards={dialog.uids.map((u) => game.cards.find((c) => c.uid === u)!).filter(Boolean)} onDone={(plan) => act((g) => arrangeTop(g, plan))} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'token' && (
        <TokenDialog
          tokens={tokens}
          onPick={(t, n) => act((g) => createTokenCards(g, t.card, n))}
          onMake={(name, pt, n) =>
            act((g) => {
              let next = g;
              for (let i = 0; i < n; i++) next = createToken(next, name, pt || undefined);
              return next;
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
    </LayoutGroup>
  );
}
