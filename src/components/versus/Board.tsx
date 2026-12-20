import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isCreature, stats, type CardDb, type GCard } from '../../lib/game/engine';
import { useCardPreview, useTapPreview } from '../CardPreview';

export function GameCard({ card, db, size = 'md', selected, onClick, faceDown }: { card: GCard; db: CardDb; size?: 'sm' | 'md' | 'lg'; selected?: boolean; onClick?: () => void; faceDown?: boolean }) {
  const info = db.get(card.name);
  const preview = useCardPreview(faceDown ? undefined : info?.image, info?.backImage);
  const width = size === 'lg' ? 'w-[92px] sm:w-[112px]' : size === 'md' ? 'w-[64px] sm:w-[84px]' : 'w-[46px] sm:w-[56px]';
  const creature = isCreature(card, db);
  const s = creature ? stats(card, db) : null;
  return (
    <motion.button
      type="button"
      layoutId={card.id}
      onClick={onClick}
      animate={{ rotate: card.tapped ? 90 : 0, y: card.attacking ? (card.owner === 'ai' ? 14 : -14) : 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 28 }}
      aria-label={faceDown ? 'Face-down card' : `${card.name}${card.tapped ? ', tapped' : ''}${card.attacking ? ', attacking' : ''}${s ? `, ${s.power}/${s.toughness}` : ''}${card.damage ? `, ${card.damage} damage` : ''}`}
      aria-pressed={selected}
      className={`relative shrink-0 cursor-pointer overflow-visible rounded-[7%] border-0 bg-transparent p-0 ${width} aspect-[63/88] ${card.tapped ? 'mx-3 sm:mx-4' : ''}`}
      {...preview}
    >
      <span className={`block h-full w-full overflow-hidden rounded-[7%] bg-raised shadow-[0_6px_18px_rgba(0,0,0,0.5)] ${selected ? 'ring-3 ring-[var(--deck-accent)]' : ''} ${card.attacking ? 'ring-3 ring-minus' : ''} ${card.blocking ? 'ring-3 ring-mana-u' : ''}`}>
        {faceDown ? (
          <span className="block h-full w-full bg-[repeating-linear-gradient(45deg,#2a2d33_0_6px,#22252a_6px_12px)]" />
        ) : card.token ? (
          <span className="flex h-full flex-col justify-between bg-gradient-to-b from-line to-raised p-1.5 text-left text-[10px] leading-tight text-bone">
            <span className="font-semibold">{card.name}</span>
            <span className="text-muted">Token</span>
          </span>
        ) : info?.image ? (
          <img src={info.image} alt="" draggable={false} className="h-full w-full object-cover" />
        ) : (
          <span className="block p-1.5 text-left text-[10px] text-bone">{card.name}</span>
        )}
      </span>
      {!faceDown && (s || card.counters !== 0 || card.sick) && (
        <span className="pointer-events-none absolute -bottom-1.5 left-1/2 flex -translate-x-1/2 gap-0.5 whitespace-nowrap">
          {s && <span className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${card.damage ? 'bg-minus text-ink' : 'bg-ink/90 text-bone'}`}>{`${s.power}/${s.toughness - card.damage}`}</span>}
          {card.counters !== 0 && !creature && <span className="rounded-full bg-mana-u px-1.5 text-[11px] font-bold text-ink">{card.counters}</span>}
          {card.counters > 0 && creature && <span className="rounded-full bg-plus px-1.5 text-[11px] font-bold text-ink">{`+${card.counters}`}</span>}
        </span>
      )}
    </motion.button>
  );
}

export function Row({ label, children, empty, className = '' }: { label: string; children: ReactNode; empty?: boolean; className?: string }) {
  return (
    <section aria-label={label} className={`min-w-0 ${className}`}>
      <div className="mb-1.5 text-[12px] text-muted">{label}</div>
      <div className="flex min-h-[68px] flex-wrap items-center gap-2 sm:min-h-[90px]">{empty ? <span className="text-[13px] text-muted/70">—</span> : children}</div>
    </section>
  );
}

export interface SheetAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
}

/** Bottom sheet for the selected card: big image and what you can do with it. */
export function CardSheet({ card, db, actions, onClose }: { card: GCard | null; db: CardDb; actions: SheetAction[]; onClose: () => void }) {
  const info = card && db.get(card.name);
  const tap = useTapPreview(info?.image, info?.backImage);
  return (
    <AnimatePresence>
      {card && (
        <motion.div
          key={card.id}
          role="dialog"
          aria-label={card.name}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-[520px] gap-4 rounded-[var(--radius-panel)] border border-line bg-panel/95 p-4 shadow-2xl backdrop-blur-md"
        >
          {info?.image && !card.token ? <img src={info.image} alt="" onClick={tap} className="w-28 shrink-0 self-start rounded-[7%] sm:w-36" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold">{card.name}</div>
                <div className="text-[12px] text-muted">{`${card.owner === 'you' ? 'Yours' : "Claude's"} · ${card.zone}${card.tapped ? ' · tapped' : ''}${card.damage ? ` · ${card.damage} damage` : ''}`}</div>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {actions.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  onClick={a.onClick}
                  className={`min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] ${a.primary ? 'border-bone bg-bone font-semibold text-ink hover:bg-white' : 'border-line bg-transparent text-soft hover:bg-raised hover:text-bone'}`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function LifeBox({ label, life, onChange, accent }: { label: string; life: number; onChange: (n: number) => void; accent?: boolean }) {
  const btn = 'inline-flex size-9 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line';
  return (
    <div className={`flex items-center gap-2 rounded-2xl px-3 py-2 ${accent ? 'bg-[color-mix(in_oklab,var(--deck-accent)_20%,var(--color-panel))] ring-2 ring-[var(--deck-accent)]' : 'bg-panel'}`}>
      <span className="text-[12px] text-muted">{label}</span>
      <button type="button" className={btn} aria-label={`${label}: lose 1 life`} onClick={() => onChange(life - 1)}>
        −
      </button>
      <span className="w-9 text-center font-display text-2xl font-extrabold tabular-nums">{life}</span>
      <button type="button" className={btn} aria-label={`${label}: gain 1 life`} onClick={() => onChange(life + 1)}>
        +
      </button>
    </div>
  );
}
