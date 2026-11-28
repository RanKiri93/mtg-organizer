// A deck's colors as an accent: the share of each color's mana symbols,
// drawn as a ring ("pie") and a stripe, plus a single dominant accent color.
import { useEffect, useState } from 'react';
import type { ResolvedEntry } from '../../lib/stats';
import { COLORS, colorPips, type Color } from '../../lib/stats';

export const COLOR_NAMES = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' } as const;
export const COLOR_VARS = { W: 'var(--color-mana-w)', U: 'var(--color-mana-u)', B: 'var(--color-mana-b)', R: 'var(--color-mana-r)', G: 'var(--color-mana-g)' } as const;
const COLOR_HEX: Record<Color, string> = { W: '#f3e6b5', U: '#3e8edb', B: '#8a7f99', R: '#e0613b', G: '#3f9b62' };

export interface Share {
  color: Color;
  share: number;
}

export function colorShares(entries: ResolvedEntry[]): Share[] {
  const pips = colorPips(entries);
  const total = COLORS.reduce((n, c) => n + pips[c], 0);
  return total ? COLORS.filter((c) => pips[c] > 0).map((c) => ({ color: c, share: pips[c] / total })) : [];
}

/** Hard-stop gradient stops in color-pie order, e.g. "#3e8edb 0% 64%, #e0613b 64% 100%". */
function stops(shares: Share[]): string {
  let at = 0;
  return shares
    .map((s) => {
      const from = at * 100;
      at += s.share;
      return `${COLOR_HEX[s.color]} ${from.toFixed(1)}% ${(at * 100).toFixed(1)}%`;
    })
    .join(', ');
}

/** CSS custom properties that theme a deck page: one accent plus the pie and stripe gradients. */
export function deckThemeVars(shares: Share[], artColor?: string): Record<string, string> {
  const dominant = [...shares].sort((a, b) => b.share - a.share)[0];
  const accent = dominant ? COLOR_HEX[dominant.color] : (artColor ?? '#b8b4ad');
  const s = shares.length ? stops(shares) : `${accent} 0% 100%`;
  return {
    '--deck-accent': accent,
    '--deck-accent-soft': `color-mix(in oklab, ${accent} 30%, #eceae6)`,
    '--deck-pie': `conic-gradient(from -90deg, ${s})`,
    '--deck-stripe': `linear-gradient(90deg, ${s})`,
    '--deck-art': artColor ?? accent,
  };
}

/** The color pie: a ring split by each color's share of the deck's mana symbols. */
export function ManaRing({ shares, size = 28, label = true }: { shares: Share[]; size?: number; label?: boolean }) {
  const desc = shares.length ? shares.map((s) => `${COLOR_NAMES[s.color]} ${Math.round(s.share * 100)}%`).join(', ') : 'Colorless';
  return (
    <span className="inline-flex items-center gap-2" title={desc}>
      <span
        role="img"
        aria-label={`Colors: ${desc}`}
        className="inline-block shrink-0 rounded-full"
        style={{
          width: size,
          height: size,
          background: shares.length ? `conic-gradient(from -90deg, ${stops(shares)})` : '#b8b4ad',
          mask: `radial-gradient(circle, transparent ${size * 0.28}px, #000 ${size * 0.28 + 0.5}px)`,
          WebkitMask: `radial-gradient(circle, transparent ${size * 0.28}px, #000 ${size * 0.28 + 0.5}px)`,
        }}
      />
      {label && <span className="text-[13px] font-semibold">{shares.map((s) => `${s.color} ${Math.round(s.share * 100)}%`).join(' · ') || 'Colorless'}</span>}
    </span>
  );
}

/** Most vivid common color of an image (Scryfall art allows cross-origin reads). */
async function dominantColor(src: string): Promise<string | undefined> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 24;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(img, 0, 0, 24, 24);
  const data = ctx.getImageData(0, 0, 24, 24).data;
  // Bucket by coarse hue, weight by saturation, skip near-black/white pixels.
  const buckets = new Map<number, { w: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max ? (max - min) / max : 0;
    if (max < 40 || min > 225 || sat < 0.2) continue;
    const hue = Math.round((Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI / 30);
    const bucket = buckets.get(hue) ?? { w: 0, r: 0, g: 0, b: 0 };
    bucket.w += sat;
    bucket.r += r * sat;
    bucket.g += g * sat;
    bucket.b += b * sat;
    buckets.set(hue, bucket);
  }
  const best = [...buckets.values()].sort((a, b) => b.w - a.w)[0];
  if (!best) return undefined;
  const hex = (v: number) => Math.round(v / best.w).toString(16).padStart(2, '0');
  return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`;
}

export function useArtColor(src: string | undefined): string | undefined {
  const [color, setColor] = useState<string>();
  useEffect(() => {
    if (!src) return;
    let live = true;
    dominantColor(src)
      .then((c) => live && setColor(c))
      .catch(() => live && setColor(undefined));
    return () => {
      live = false;
    };
  }, [src]);
  return color;
}
