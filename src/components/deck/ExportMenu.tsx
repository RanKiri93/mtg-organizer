import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Capacitor } from '@capacitor/core';
import type { Deck } from '../../data/db';
import { exportDeck, type ExportFormat } from '../../lib/exportDeck';

const OPTIONS: [ExportFormat, string][] = [
  ['mtgo', 'Copy for MTGO'],
  ['arena', 'Copy for Arena'],
  ['moxfield', 'Copy for Moxfield'],
];

const item = 'flex min-h-11 w-full cursor-pointer items-center rounded-xl border-0 bg-transparent px-3 text-left text-[15px] text-bone no-underline hover:bg-line';

export function ExportMenu({ deck }: { deck: Deck }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const copy = async (format: ExportFormat, label: string) => {
    const text = exportDeck(deck.main, deck.side, format);
    try {
      await navigator.clipboard.writeText(text);
      setDone(`${label.replace('Copy for ', '')} list copied`);
    } catch {
      prompt('Copy your list:', text);
    }
    setOpen(false);
    setTimeout(() => setDone(undefined), 2000);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-bone/40 bg-ink/40 px-5 text-[15px] font-semibold text-bone backdrop-blur-md hover:bg-bone/10"
      >
        {done ?? 'Export'}
      </button>
      {open && (
        <div role="menu" className="absolute bottom-full right-0 z-30 mb-2 w-60 rounded-2xl border border-line bg-raised p-1.5 shadow-2xl">
          {OPTIONS.map(([f, label]) => (
            <button key={f} type="button" role="menuitem" className={item} onClick={() => copy(f, label)}>
              {label}
            </button>
          ))}
          <Link role="menuitem" to={`/decks/${deck.id}/sheet`} className={item}>
            Registration sheet
          </Link>
          {deck.sideboardGuides.length > 0 && (
            <Link role="menuitem" to={`/decks/${deck.id}/sideboard`} className={item}>
              Sideboard sheet
            </Link>
          )}
          {/* Proxies are for printing, which the phone app can't do. */}
          {!Capacitor.isNativePlatform() && (
            <Link role="menuitem" to={`/decks/${deck.id}/proxies`} className={item}>
              Print proxies
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
