// The round's time left, at the top of a live match. Tapping it opens the
// controls: start one, set it to the clock on the wall, or turn it off.
import { useEffect, useId, useState } from 'react';
import { ROUND_LENGTHS, clockEnd, clockFace, shiftClock, untilNextTick } from '../lib/roundClock';

/** Draws the clock again each time it has something new to show. */
function useTicks(endsAt: number | undefined) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (endsAt === undefined) return;
    let timer = 0;
    const tick = () => {
      clearTimeout(timer);
      const at = Date.now();
      setTick(at);
      timer = window.setTimeout(tick, untilNextTick(endsAt, at));
    };
    tick();
    // Timers stand still while the phone is locked.
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [endsAt]);
}

const tone = { running: 'bg-panel text-bone', ending: 'bg-warn-bg text-warn', over: 'bg-minus-bg text-minus' };
const spoken = { running: '', ending: 'Five minutes or less left in the round', over: 'Time is up in the round' };
const control = 'min-h-11 cursor-pointer rounded-full border border-line bg-transparent text-[15px] text-soft hover:bg-raised';

export function useRoundClock(endsAt: number | undefined, onChange: (endsAt: number | undefined) => void) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  useTicks(endsAt);
  // Read while drawing: a time kept from the last tick would show a new clock a second too long.
  const face = endsAt === undefined ? undefined : clockFace(endsAt, Date.now());

  const button = (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        aria-label={face ? `Round clock, ${face.text}` : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-full border-0 px-4 tabular-nums hover:bg-raised ${face ? `text-[17px] font-semibold ${tone[face.phase]}` : 'bg-transparent text-[15px] text-soft'}`}
      >
        {face?.text ?? 'Round clock'}
      </button>
      <span role="status" className="sr-only">
        {face && spoken[face.phase]}
      </span>
    </>
  );

  const controls = open && (
    <div id={panel} role="group" aria-label="Round clock" className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-panel)] bg-panel p-3">
      {endsAt === undefined ? (
        ROUND_LENGTHS.map((m) => (
          <button
            key={m}
            type="button"
            className={`${control} px-4`}
            onClick={() => {
              onChange(clockEnd(m, Date.now()));
              setOpen(false);
            }}
          >
            {`${m} min`}
          </button>
        ))
      ) : (
        <>
          {[-5, -1, 1, 5].map((m) => (
            <button key={m} type="button" aria-label={`${m < 0 ? 'Take off' : 'Add'} ${Math.abs(m)} minute${Math.abs(m) === 1 ? '' : 's'}`} className={`${control} flex-1 whitespace-nowrap px-1`} onClick={() => onChange(shiftClock(endsAt, m, Date.now()))}>
              {`${m < 0 ? '−' : '+'}${Math.abs(m)} min`}
            </button>
          ))}
          <button
            type="button"
            className={`${control} px-4`}
            onClick={() => {
              onChange(undefined);
              setOpen(false);
            }}
          >
            Turn off
          </button>
        </>
      )}
    </div>
  );

  return { button, controls };
}
