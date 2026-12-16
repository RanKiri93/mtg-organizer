import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Capacitor } from '@capacitor/core';
import { useDeck } from '../data/repo';
import { sideboardSheet, splitColumns, type SheetColumn, type SheetRow } from '../lib/sideboardSheet';

/** Matchup columns that fit across a printed page beside the card names. */
const PER_TABLE = 12;

const nameCell = 'sticky left-0 z-10 w-[190px] border-r border-neutral-400 bg-white py-1 pr-2 text-left max-sm:w-[150px]';
const cell = 'w-[42px] border-r border-neutral-200 py-1 text-center tabular-nums';

function Rows({ title, sign, rows, columns }: { title: string; sign: '+' | '−'; rows: SheetRow[]; columns: number[] }) {
  return (
    <tbody>
      <tr>
        <th scope="rowgroup" className={`${nameCell} pt-3 font-bold`}>
          {title}
        </th>
        <td colSpan={columns.length} />
      </tr>
      {rows.map((r) => (
        <tr key={r.name}>
          <th scope="row" className={`${nameCell} font-normal`}>
            <span className="flex">
              <span className="w-5 shrink-0 tabular-nums text-neutral-500">{r.available}</span>
              {r.name}
            </span>
          </th>
          {columns.map((c) => (
            <td key={c} className={cell}>
              {r.counts[c] > 0 && <strong>{`${sign}${r.counts[c]}`}</strong>}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/** What to look at before relying on the sheet. */
const problem = (c: SheetColumn) =>
  [c.stale && 'asks for more copies than the deck has', c.in !== c.out && `brings in ${c.in} but takes out ${c.out}`].filter(Boolean).join(', and ');

/** All sideboard plans on one page, to print or to open on a phone between games. */
export function SideboardSheet() {
  const { id } = useParams();
  const deck = useDeck(id);
  const [notes, setNotes] = useState(true);
  if (deck === undefined) return null;
  if (deck === null)
    return (
      <p className="text-soft">
        That deck doesn't exist. <Link to="/">Back to your decks</Link>
      </p>
    );

  const sheet = sideboardSheet(deck.sideboardGuides, deck.main, deck.side);
  const tables = splitColumns(sheet.columns.length, PER_TABLE);
  const withNotes = sheet.columns.filter((c) => c.notes);
  const problems = sheet.columns.filter(problem);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 print:hidden">
        <Link to={`/decks/${deck.id}`} className="inline-flex min-h-11 items-center text-soft">
          ← Back to deck
        </Link>
        {/* The Android app's web view can't print. */}
        {!Capacitor.isNativePlatform() && tables.length > 0 && (
          <button type="button" onClick={() => window.print()} className="min-h-11 cursor-pointer rounded-full border-0 bg-bone px-5 font-semibold text-ink">
            Print
          </button>
        )}
        {withNotes.length > 0 && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px] text-soft">
            <input type="checkbox" className="size-4" checked={notes} onChange={(e) => setNotes(e.target.checked)} />
            Include notes
          </label>
        )}
      </div>

      {problems.length > 0 && (
        <div role="alert" className="mx-auto mb-4 max-w-[800px] rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn print:hidden">
          Check these plans on the deck page first:
          <ul className="m-0 mt-1 list-none p-0">
            {problems.map((c) => (
              <li key={c.id}>{`${c.opponent} ${problem(c)}.`}</li>
            ))}
          </ul>
        </div>
      )}

      {tables.length === 0 ? (
        <p className="text-soft">No matchups yet. Add one in the deck's sideboard guide, and it will show up here.</p>
      ) : (
        <article className="mx-auto max-w-[800px] rounded-xl bg-white p-8 font-sans text-black max-sm:p-4 print:max-w-none print:rounded-none print:p-0">
          <h1 className="m-0 text-xl font-bold">{`${deck.name}: sideboarding`}</h1>
          {tables.map((columns) => (
            <div key={columns[0]} className="mt-4 break-inside-avoid overflow-x-auto print:overflow-visible">
              <table className="table-fixed border-separate border-spacing-0 text-[13px] [&_td]:border-b [&_td]:border-b-neutral-300 [&_th]:border-b [&_th]:border-b-neutral-300">
                <thead>
                  <tr>
                    <td className={nameCell} />
                    {columns.map((c) => (
                      <th key={c} scope="col" className="w-[42px] border-r border-neutral-200 px-1 pb-1.5 align-bottom">
                        <span className="mx-auto block max-h-36 rotate-180 text-left leading-tight [writing-mode:vertical-rl]">
                          {sheet.columns[c].opponent}
                          {sheet.columns[c].stale && ' *'}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <Rows title="Bring in" sign="+" rows={sheet.in} columns={columns} />
                <Rows title="Take out" sign="−" rows={sheet.out} columns={columns} />
                <tfoot>
                  <tr>
                    <th scope="row" className={`${nameCell} pt-3 font-bold`}>
                      Total in / out
                    </th>
                    {columns.map((c) => {
                      const { in: ins, out: outs } = sheet.columns[c];
                      return <td key={c} className={`${cell} pt-3 ${ins === outs ? '' : 'font-bold text-red-700'}`}>{`${ins}/${outs}`}</td>;
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
          ))}
          {sheet.columns.some((c) => c.stale) && <p className="mb-0 mt-3 text-[12px]">* This plan asks for more copies than the deck has.</p>}
          {notes && withNotes.length > 0 && (
            <dl className="m-0 mt-6 columns-2 gap-8 text-[13px] leading-snug max-sm:columns-1 print:columns-2">
              {withNotes.map((c) => (
                <div key={c.id} className="mb-3 break-inside-avoid">
                  <dt className="font-bold">{c.opponent}</dt>
                  <dd className="m-0 whitespace-pre-line">{c.notes}</dd>
                </div>
              ))}
            </dl>
          )}
        </article>
      )}
    </div>
  );
}
