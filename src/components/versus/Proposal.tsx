import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { describe, describeEffect, type AiAction, type Window } from '../../lib/game/actions';
import type { GameState } from '../../lib/game/engine';
import { Button } from '../ui';

export type AiStatus =
  | { kind: 'idle' }
  | { kind: 'thinking'; window: Window; attempt: number }
  | { kind: 'proposal'; window: Window; action: AiAction; warnings: string[] }
  | { kind: 'error'; window: Window; message: string };

const WINDOW_LABEL: Record<Window, string> = { main: 'Claude’s turn', block: 'Claude is blocking', respond: 'Claude may respond', resolve: 'Claude is choosing' };

export function Proposal({
  status,
  game,
  onAccept,
  onDecline,
  onRetry,
  onSkip,
}: {
  status: AiStatus;
  game: GameState;
  onAccept: () => void;
  onDecline: (reason: string, remember: boolean) => void;
  onRetry: () => void;
  onSkip: () => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [remember, setRemember] = useState(true);
  if (status.kind === 'idle') return null;

  const decline = () => {
    onDecline(reason.trim(), remember);
    setDeclining(false);
    setReason('');
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-[var(--radius-panel)] border border-[color-mix(in_oklab,var(--deck-accent)_55%,transparent)] bg-panel p-4 sm:p-5"
      role="region"
      aria-live="polite"
      aria-label="Claude's move"
    >
      <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold tracking-wide text-muted uppercase">
        <span className={`size-2 rounded-full ${status.kind === 'thinking' ? 'animate-pulse bg-[var(--deck-accent)]' : status.kind === 'error' ? 'bg-minus' : 'bg-plus'}`} aria-hidden="true" />
        {WINDOW_LABEL[status.window]}
      </div>

      {status.kind === 'thinking' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[15px] text-soft">{status.attempt > 1 ? 'Claude is reconsidering…' : 'Claude is thinking…'}</p>
          <Button variant="ghost" onClick={onSkip}>
            Skip Claude's move
          </Button>
        </div>
      )}

      {status.kind === 'error' && (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-[15px] text-minus">{status.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onRetry}>Try again</Button>
            <Button variant="ghost" onClick={onSkip}>
              Skip Claude's move
            </Button>
          </div>
        </div>
      )}

      {status.kind === 'proposal' && (
        <div className="flex flex-col gap-3">
          <div>
            <p className="m-0 font-display text-[22px] font-bold leading-tight">{describe(game, status.action)}</p>
            {status.action.say && <p className="m-0 mt-1 text-[15px] text-soft italic">“{status.action.say}”</p>}
          </div>
          {(status.action.type === 'cast_spell' || status.action.type === 'use_ability') && (status.action.effects.length > 0 || status.action.tap_ids.length > 0) && (
            <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-[13px]">
              {status.action.tap_ids.length > 0 && (
                <li className="rounded-full bg-raised px-2.5 py-1 text-soft">{`Tap ${status.action.tap_ids.map((id) => game.cards.find((c) => c.id === id)?.name ?? id).join(', ')}`}</li>
              )}
              {status.action.type === 'use_ability' && status.action.sacrifice_self && <li className="rounded-full bg-raised px-2.5 py-1 text-soft">Sacrifice it</li>}
              {status.action.effects.map((e, i) => (
                <li key={i} className="rounded-full bg-raised px-2.5 py-1 text-bone">
                  {describeEffect(game, e)}
                </li>
              ))}
            </ul>
          )}
          {status.warnings.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 rounded-xl bg-warn-bg px-3 py-2 text-[13px] text-warn">
              {status.warnings.map((w) => (
                <li key={w}>{`Looks off: ${w}`}</li>
              ))}
            </ul>
          )}
          <AnimatePresence initial={false} mode="wait">
            {declining ? (
              <motion.div key="why" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-2">
                <label className="block">
                  <span className="mb-1.5 block text-[13px] text-muted">Why is it illegal? Claude gets this as feedback.</span>
                  <textarea
                    autoFocus
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && decline()}
                    placeholder={status.warnings[0] ?? 'e.g. Ragavan came in this turn, so it can’t attack.'}
                    className="w-full rounded-xl border border-line bg-ink px-3 py-2 text-[15px] text-bone placeholder:text-muted focus:border-[var(--deck-accent)] focus:outline-none"
                  />
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-soft">
                  <input type="checkbox" className="size-4 accent-[var(--deck-accent)]" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  Remember as a ruling for the rest of this game
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={decline}>Decline and ask again</Button>
                  <Button variant="ghost" onClick={() => setDeclining(false)}>
                    Back
                  </Button>
                </div>
              </motion.div>
            ) : (
              <motion.div key="choose" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-wrap gap-2">
                <Button onClick={onAccept}>Accept</Button>
                <Button variant="outline" onClick={() => setDeclining(true)}>
                  Decline…
                </Button>
                <Button variant="ghost" onClick={onSkip}>
                  Skip Claude's move
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
}
