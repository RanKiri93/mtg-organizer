import type { DeckEntry } from './parseDeck';

export type ExportFormat = 'mtgo' | 'arena' | 'moxfield';

const line = (e: DeckEntry, f: ExportFormat) => `${e.quantity} ${f === 'mtgo' ? e.name.replace(' // ', '/') : e.name}`;

/** Text decklists in the shape each client's importer expects. */
export function exportDeck(main: DeckEntry[], side: DeckEntry[], format: ExportFormat): string {
  const m = main.filter((e) => e.quantity > 0).map((e) => line(e, format));
  const s = side.filter((e) => e.quantity > 0).map((e) => line(e, format));
  switch (format) {
    case 'arena':
      return ['Deck', ...m, ...(s.length ? ['', 'Sideboard', ...s] : [])].join('\n');
    case 'moxfield':
      return [...m, ...(s.length ? ['', 'SIDEBOARD:', ...s] : [])].join('\n');
    case 'mtgo':
      return [...m, ...(s.length ? ['', ...s] : [])].join('\n');
  }
}
