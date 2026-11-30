// A small Markdown renderer for chat replies: paragraphs, bullet and numbered
// lists, headings, bold, italics, inline code, links and [[Card Name]]
// references (shown as the name, with the card's image on hover, or on tap on touch screens). It builds
// React elements directly (no innerHTML), so model output can't inject markup.
import type { ReactNode } from 'react';
import { useCardPreview, useTapPreview } from './CardPreview';

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[\[[^\][]+\]\]|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;

/** Scryfall answers this with a redirect to the card's image, so any card name works without a lookup first. */
export const cardImageUrl = (name: string) => `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(name)}&format=image&version=normal`;

export function CardName({ name }: { name: string }) {
  const src = cardImageUrl(name);
  const preview = useCardPreview(src);
  const tap = useTapPreview(src);
  return (
    <span {...preview} onClick={tap} className="cursor-default font-medium text-bone underline decoration-line decoration-dotted underline-offset-2 hover:decoration-bone">
      {name}
    </span>
  );
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith('**')) out.push(<strong key={k}>{inline(t.slice(2, -2), k)}</strong>);
    else if (t.startsWith('[[')) out.push(<CardName key={k} name={t.slice(2, -2).trim()} />);
    else if (t.startsWith('`')) out.push(<code key={k} className="rounded bg-ink px-1 py-0.5 text-[0.92em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith('[')) {
      const label = t.slice(1, t.indexOf(']'));
      out.push(
        <a key={k} href={m[2]} target="_blank" rel="noopener noreferrer" className="text-bone underline decoration-line underline-offset-2 hover:decoration-bone">
          {label}
        </a>,
      );
    } else out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block = { kind: 'p'; text: string } | { kind: 'h'; text: string } | { kind: 'ul'; items: string[] } | { kind: 'ol'; items: string[] };

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  for (const line of src.replace(/\r/g, '').split('\n')) {
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    const prev = blocks.at(-1);
    if (bullet || numbered) {
      const kind = bullet ? 'ul' : 'ol';
      const item = (bullet ?? numbered)![1];
      if (prev && prev.kind === kind) prev.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else if (heading) blocks.push({ kind: 'h', text: heading[1] });
    else if (!line.trim()) blocks.push({ kind: 'p', text: '' });
    else if (prev && prev.kind === 'p' && prev.text) prev.text += `\n${line}`;
    else if (prev && (prev.kind === 'ul' || prev.kind === 'ol') && /^\s{2,}\S/.test(line)) prev.items[prev.items.length - 1] += ` ${line.trim()}`;
    else blocks.push({ kind: 'p', text: line });
  }
  return blocks.filter((b) => b.kind !== 'p' || b.text);
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2.5 leading-relaxed">
      {parseBlocks(text).map((b, i) => {
        const k = String(i);
        if (b.kind === 'h') return <p key={k} className="m-0 font-semibold">{inline(b.text, k)}</p>;
        if (b.kind === 'p') return <p key={k} className="m-0 whitespace-pre-line">{inline(b.text, k)}</p>;
        const items = b.items.map((it, j) => <li key={j}>{inline(it, `${k}-${j}`)}</li>);
        return b.kind === 'ul' ? (
          <ul key={k} className="m-0 flex list-disc flex-col gap-1 pl-5">{items}</ul>
        ) : (
          <ol key={k} className="m-0 flex list-decimal flex-col gap-1 pl-5">{items}</ol>
        );
      })}
    </div>
  );
}
