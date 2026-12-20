// Two decks next to each other: headline numbers, curves, and every card that
// differs. The second deck is in the address (?with=), so the page can be reopened.
import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Deck } from '../data/db';
import { useDeck, useDecks, useResolvedEntries } from '../data/repo';
import { closestDecks, compareBoard, sharedCopies, type CompareRow } from '../lib/compareDecks';
import type { Board } from '../lib/deckDiff';
import { formatRecord, record } from '../lib/matches';
import { cardKey, type Card } from '../lib/scryfall';
import { curveCounts, keyNumbers, type ResolvedEntry } from '../lib/stats';
import { money, totals } from '../lib/wishlist';
import { Curve } from '../components/deck/History';
import { useCardPreview, useTapPreview } from '../components/CardPreview';
import { Panel, fieldClass, pct } from '../components/ui';

const size = (es: { quantity: number }[]) => es.reduce((n, e) => n + e.quantity, 0);
const numCol = 'w-20 px-1.5 text-center align-bottom sm:w-32';

function CardRow({ row, card }: { row: CompareRow; card?: Card }) {
  const preview = useCardPreview(card?.image, card?.backImage);
  const tap = useTapPreview(card?.image, card?.backImage);
  const cell = (n: number, other: number) => (
    <td className={`${numCol} py-2 tabular-nums`}>
      <span className={`inline-block min-w-8 rounded-full px-2 py-0.5 ${n > other ? 'bg-plus-bg font-semibold text-plus' : n ? '' : 'text-muted'}`}>{n || '–'}</span>
    </td>
  );
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-2 pr-2 text-left font-normal [overflow-wrap:anywhere]" {...preview} onClick={tap}>
        {row.name}
      </th>
      {cell(row.a, row.b)}
      {cell(row.b, row.a)}
    </tr>
  );
}

function CardTable({ rows, names, cards }: { rows: CompareRow[]; names: [string, string]; cards: Map<string, Card> }) {
  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <thead>
        <tr className="text-[12px] text-muted">
          <th className="pb-1.5 text-left align-bottom font-normal">Card</th>
          {names.map((n, i) => (
            <th key={i} className={`${numCol} pb-1.5 font-normal [overflow-wrap:anywhere]`}>
              {n}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <CardRow key={r.name} row={r} card={cards.get(cardKey(r.name))} />
        ))}
      </tbody>
    </table>
  );
}

function BoardPanel({ title, board, a, b, cards }: { title: string; board: Board; a: Deck; b: Deck; cards: Map<string, Card> }) {
  const rows = compareBoard(a, b, board);
  if (!rows.length) return null;
  const differ = rows.filter((r) => r.a !== r.b);
  const same = rows.filter((r) => r.a === r.b);
  return (
    <Panel title={title} action={<span className="text-[13px] text-muted">{`${sharedCopies(a[board], b[board])} cards in common`}</span>} className="flex-[1_1_440px]">
      {differ.length ? <CardTable rows={differ} names={[a.name, b.name]} cards={cards} /> : <p className="m-0 text-soft">No differences.</p>}
      {differ.length > 0 && same.length > 0 && (
        <details className="mt-4">
          <summary className="min-h-9 cursor-pointer text-sm text-soft">{`Same in both (${size(same.map((r) => ({ quantity: r.a })))} cards)`}</summary>
          <ul className="m-0 mt-2 list-none columns-2 gap-6 p-0 text-sm text-soft">
            {same.map((r) => (
              <li key={r.name} className="break-inside-avoid py-1">{`${r.a} ${r.name}`}</li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

function Comparison({ a, b }: { a: Deck; b: Deck }) {
  const mainA = useResolvedEntries(a.main);
  const mainB = useResolvedEntries(b.main);
  const sideA = useResolvedEntries(a.side);
  const sideB = useResolvedEntries(b.side);
  const resolved = [mainA, sideA, mainB, sideB];
  const error = resolved.find((r) => r.error)?.error;
  const cards = useMemo(
    () => new Map([mainA, sideA, mainB, sideB].flatMap((r) => r.entries ?? []).flatMap((e) => (e.card ? [[cardKey(e.name), e.card] as const] : []))),
    [mainA.entries, sideA.entries, mainB.entries, sideB.entries],
  );
  if (!mainA.entries || !mainB.entries || !sideA.entries || !sideB.entries) return <p className="text-muted">Loading cards…</p>;

  const figures = (deck: Deck, main: ResolvedEntry[]) => {
    const n = keyNumbers(main);
    const price = totals([...deck.main, ...deck.side].map((e) => ({ key: cardKey(e.name), quantity: e.quantity })), cards);
    return {
      'Main deck': String(n.size),
      Sideboard: String(size(deck.side)),
      Lands: String(n.lands),
      'Avg. mana value': n.avgMv.toFixed(2),
      'Keepable 7s': pct(n.keepable),
      Price: price.map(money).join(' + ') || '–',
      ...(a.matches?.length || b.matches?.length ? { Matches: deck.matches?.length ? formatRecord(record(deck.matches)) : '–' } : {}),
    };
  };
  const fa = figures(a, mainA.entries);
  const fb: Record<string, string> = figures(b, mainB.entries);
  const ca = curveCounts(mainA.entries);
  const cb = curveCounts(mainB.entries);
  const max = Math.max(1, ...ca, ...cb);

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p role="alert" className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">
          Couldn't reach Scryfall, so some numbers may be missing cards.
        </p>
      )}
      <div className="flex flex-wrap items-start gap-4">
        <BoardPanel title="Main deck" board="main" a={a} b={b} cards={cards} />
        <BoardPanel title="Sideboard" board="side" a={a} b={b} cards={cards} />
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <Panel title="Numbers" className="flex-[1_1_440px]">
          <table className="w-full table-fixed border-collapse text-sm">
            <thead>
              <tr className="text-[12px] text-muted">
                <td />
                {[a, b].map((d) => (
                  <th key={d.id} className={`w-24 px-2 pb-1.5 text-center align-bottom font-normal [overflow-wrap:anywhere] sm:w-32`}>
                    {d.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(fa).map(([label, value]) => (
                <tr key={label} className="border-t border-line">
                  <th scope="row" className="py-2 pr-2 text-left font-normal text-muted">
                    {label}
                  </th>
                  {[value, fb[label]].map((v, i) => (
                    <td key={i} className={`px-2 py-2 text-center tabular-nums ${value !== fb[label] ? 'font-semibold' : 'text-soft'}`}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="Mana curve" className="flex-[1_1_440px]">
          <div className="flex flex-wrap gap-6">
            {[
              { d: a, c: ca },
              { d: b, c: cb },
            ].map(({ d, c }) => (
              <div key={d.id} className="flex min-w-0 flex-[1_1_180px]">
                <Curve title={d.name} counts={c} max={max} />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function ComparePage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const deck = useDeck(id);
  const decks = useDecks();
  const others = useMemo(() => (deck && decks ? closestDecks(deck, decks) : []), [deck, decks]);
  if (deck === undefined || !decks) return null;
  if (deck === null)
    return (
      <p className="text-soft">
        That deck doesn't exist. <Link to="/">Back to your decks</Link>
      </p>
    );
  const other = others.find((d) => d.id === params.get('with')) ?? others[0];

  return (
    <div className="flex flex-col gap-4" style={{ ['--deck-accent-soft' as string]: 'var(--color-mana-u)' }}>
      <Link to={`/decks/${deck.id}`} className="self-start text-soft">
        ← Back to deck
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 min-w-0 font-display text-[clamp(32px,5vw,56px)] font-extrabold leading-none tracking-tight [overflow-wrap:anywhere]">{deck.name}</h1>
        {other && (
          <label className="min-w-0 flex-[0_1_360px] max-sm:flex-[1_1_100%]">
            <span className="mb-1.5 block text-[13px] text-muted">Compared with</span>
            <select className={fieldClass} value={other.id} onChange={(e) => setParams({ with: e.target.value }, { replace: true })}>
              {others.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {other ? <Comparison key={`${deck.id}-${other.id}`} a={deck} b={other} /> : <p className="m-0 text-soft">This is your only deck. Make a copy of it from its More menu, or add another, to compare them.</p>}
    </div>
  );
}
