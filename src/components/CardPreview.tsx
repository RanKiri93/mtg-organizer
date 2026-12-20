import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { PREVIEW_HEIGHT, PREVIEW_SPLIT, PREVIEW_WIDTH, placePreview } from '../lib/previewPlace';

// One floating card image for the whole app, rendered in a portal at body level.
// It lives outside the page layout, so showing it can't reflow anything
// (an in-place preview inside the multi-column decklist did, and flickered).

interface Faces {
  src: string;
  /** The other side of a double-faced card. */
  back?: string;
}

interface Preview extends Faces {
  x: number;
  y: number;
}

interface PreviewApi {
  show: (faces: Faces, x: number, y: number) => void;
  move: (x: number, y: number) => void;
  hide: () => void;
  /** Touch screens: show the card large in the middle of the screen until the next tap. */
  pin: (faces: Faces) => void;
}

const PreviewContext = createContext<PreviewApi | null>(null);

const canHover = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/** A card filling the screen, closed by a tap anywhere, Escape or going back. Double-faced cards can be turned over. */
function PinnedCard({ src, back, onClose }: Faces & { onClose: () => void }) {
  const [turned, setTurned] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Focus goes to the card while it's open, then back to what opened it.
  useEffect(() => {
    const opener = document.activeElement;
    box.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    // Captured first, so Escape closes the card and nothing under it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('popstate', onClose);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('popstate', onClose);
    };
  }, [onClose]);

  useEffect(() => {
    // Loaded ahead, so turning the card over doesn't show a gap.
    if (back) new Image().src = back;
  }, [back]);

  return (
    <motion.div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label="Card preview"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-black/75 p-6 outline-none"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <motion.img
        key={turned ? 'back' : 'front'}
        src={turned ? back : src}
        alt={turned ? 'Back of the card' : 'Card preview'}
        // No wider than leaves room for the button on a short screen.
        className="aspect-[63/88] w-full max-w-[min(340px,calc((100dvh-130px)*63/88))] rounded-[16px] shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
        initial={turned ? { rotateY: 90 } : { scale: 0.94 }}
        animate={{ scale: 1, rotateY: 0 }}
        transition={{ duration: 0.15, ease: 'easeOut' }}
      />
      {back && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setTurned((t) => !t);
          }}
          className="min-h-11 cursor-pointer rounded-full border-0 bg-bone px-6 text-[15px] font-semibold text-ink"
        >
          Turn over
        </button>
      )}
    </motion.div>
  );
}

export function CardPreviewProvider({ children }: { children: ReactNode }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pinned, setPinned] = useState<Faces | null>(null);

  const api = useMemo<PreviewApi>(
    () => ({
      show: (faces, x, y) => canHover() && setPreview({ ...faces, x, y }),
      move: (x, y) => setPreview((p) => (p ? { ...p, x, y } : p)),
      hide: () => setPreview(null),
      pin: setPinned,
    }),
    [],
  );
  const unpin = useCallback(() => setPinned(null), []);

  // Scrolling moves the page under a stationary cursor; drop the preview rather than leave it stranded.
  useEffect(() => {
    if (!preview) return;
    window.addEventListener('scroll', api.hide, { passive: true });
    return () => window.removeEventListener('scroll', api.hide);
  }, [preview, api]);

  const place = preview && placePreview(preview, { width: window.innerWidth, height: window.innerHeight }, preview.back ? 2 : 1);

  return (
    <PreviewContext.Provider value={api}>
      {children}
      {createPortal(
        <AnimatePresence>
          {preview && place && (
            <motion.div
              key="card-preview"
              aria-hidden="true"
              className="pointer-events-none fixed z-50 flex"
              style={{ ...place, height: PREVIEW_HEIGHT, gap: PREVIEW_SPLIT }}
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
            >
              {[preview.src, preview.back].map(
                (src, i) => src && <img key={i} src={src} alt="" className="h-full rounded-[14px] shadow-[0_24px_60px_rgba(0,0,0,0.6)]" style={{ width: PREVIEW_WIDTH }} />,
              )}
            </motion.div>
          )}
          {pinned && <PinnedCard key="card-pinned" {...pinned} onClose={unpin} />}
        </AnimatePresence>,
        document.body,
      )}
    </PreviewContext.Provider>
  );
}

/** On touch screens (no hover), the returned function shows the card large until the next tap; elsewhere it's undefined. */
export function useTapPreview(src: string | undefined, back?: string) {
  const api = useContext(PreviewContext);
  if (!src || !api || canHover()) return undefined;
  return () => api.pin({ src, back });
}

/** Spread the returned handlers on any element to make it preview the card on hover, with both sides if it has a `back`. */
export function useCardPreview(src: string | undefined, back?: string) {
  const api = useContext(PreviewContext);
  const onMouseEnter = useCallback((e: MouseEvent) => src && api?.show({ src, back }, e.clientX, e.clientY), [api, src, back]);
  const onMouseMove = useCallback((e: MouseEvent) => src && api?.move(e.clientX, e.clientY), [api, src]);
  const onMouseLeave = useCallback(() => api?.hide(), [api]);
  // Hide if the element unmounts while hovered (e.g. a new hand is dealt).
  useEffect(() => () => api?.hide(), [api]);
  return src ? { onMouseEnter, onMouseMove, onMouseLeave } : {};
}

/** A card's name in a list: previews the card on hover, and on touch screens opens it with a tap. `rowHovers` when the whole row already previews it. */
export function PreviewName({ name, card, rowHovers, className = '' }: { name: string; card?: { image?: string; backImage?: string }; rowHovers?: boolean; className?: string }) {
  const preview = useCardPreview(card?.image, card?.backImage);
  const tap = useTapPreview(card?.image, card?.backImage);
  return tap ? (
    <button type="button" onClick={tap} className={`cursor-pointer border-0 bg-transparent p-0 text-left text-inherit ${className}`}>
      {name}
    </button>
  ) : (
    <span {...(rowHovers ? {} : preview)} className={className}>
      {name}
    </span>
  );
}
