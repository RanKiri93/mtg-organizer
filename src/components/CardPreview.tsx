import { createContext, useCallback, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';

// One floating card image for the whole app, rendered in a portal at body level.
// It lives outside the page layout, so showing it can't reflow anything
// (an in-place preview inside the multi-column decklist did, and flickered).

const WIDTH = 250;
const HEIGHT = Math.round(WIDTH * (88 / 63));
const GAP = 20;

interface Preview {
  src: string;
  x: number;
  y: number;
}

interface PreviewApi {
  show: (src: string, x: number, y: number) => void;
  move: (x: number, y: number) => void;
  hide: () => void;
  /** Touch screens: show the card large in the middle of the screen until the next tap. */
  pin: (src: string) => void;
}

const PreviewContext = createContext<PreviewApi | null>(null);

const canHover = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

export function CardPreviewProvider({ children }: { children: ReactNode }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);

  const api = useMemo<PreviewApi>(
    () => ({
      show: (src, x, y) => canHover() && setPreview({ src, x, y }),
      move: (x, y) => setPreview((p) => (p ? { ...p, x, y } : p)),
      hide: () => setPreview(null),
      pin: (src) => setPinned(src),
    }),
    [],
  );

  // Scrolling moves the page under a stationary cursor; drop the preview rather than leave it stranded.
  useEffect(() => {
    if (!preview) return;
    window.addEventListener('scroll', api.hide, { passive: true });
    return () => window.removeEventListener('scroll', api.hide);
  }, [preview, api]);

  let left = 0;
  let top = 0;
  if (preview) {
    // Right of the cursor, or left of it near the right edge; clamped vertically to the viewport.
    left = preview.x + GAP + WIDTH > window.innerWidth ? preview.x - GAP - WIDTH : preview.x + GAP;
    top = Math.min(Math.max(8, preview.y - HEIGHT / 2), window.innerHeight - HEIGHT - 8);
  }

  return (
    <PreviewContext.Provider value={api}>
      {children}
      {createPortal(
        <AnimatePresence>
          {preview && (
            <motion.img
              key="card-preview"
              src={preview.src}
              alt=""
              aria-hidden="true"
              className="pointer-events-none fixed z-50 rounded-[14px] shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
              style={{ width: WIDTH, height: HEIGHT, left, top }}
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
            />
          )}
          {pinned && (
            <motion.div
              key="card-pinned"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
              onClick={() => setPinned(null)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <motion.img
                src={pinned}
                alt="Card preview"
                className="aspect-[63/88] w-full max-w-[340px] rounded-[16px] shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
                initial={{ scale: 0.94 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.96 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
              />
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </PreviewContext.Provider>
  );
}

/** On touch screens (no hover), the returned function shows `src` large until the next tap; elsewhere it's undefined. */
export function useTapPreview(src: string | undefined) {
  const api = useContext(PreviewContext);
  if (!src || !api || canHover()) return undefined;
  return () => api.pin(src);
}

/** Spread the returned handlers on any element to make it preview `src` on hover. */
export function useCardPreview(src: string | undefined) {
  const api = useContext(PreviewContext);
  const onMouseEnter = useCallback((e: MouseEvent) => src && api?.show(src, e.clientX, e.clientY), [api, src]);
  const onMouseMove = useCallback((e: MouseEvent) => src && api?.move(e.clientX, e.clientY), [api, src]);
  const onMouseLeave = useCallback(() => api?.hide(), [api]);
  // Hide if the element unmounts while hovered (e.g. a new hand is dealt).
  useEffect(() => () => api?.hide(), [api]);
  return src ? { onMouseEnter, onMouseMove, onMouseLeave } : {};
}
