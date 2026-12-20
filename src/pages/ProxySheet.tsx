import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useDeck, useOwnedMap, useResolvedEntries } from '../data/repo';
import { pages, PER_PAGE, printImage, proxyList, type ProxyOptions } from '../lib/proxies';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Cards print at their real size, 63 × 88 mm, three by three: 189 × 264 mm fits inside
// both A4 and US Letter with 6 mm margins. The page's own padding goes in print.
const PRINT_CSS = `@media print {
  @page { margin: 6mm; }
  main { padding: 0 !important; }
}`;

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]">
      <input type="checkbox" className="size-5 accent-[var(--color-bone)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Real-size card pictures to print, cut out and sleeve in front of a basic land: play the deck before every card has arrived. */
export function ProxySheet() {
  const { id } = useParams();
  const deck = useDeck(id);
  const owned = useOwnedMap();
  const main = useResolvedEntries(deck?.main ?? undefined);
  const side = useResolvedEntries(deck?.side ?? undefined);
  const [choice, setChoice] = useState<Partial<ProxyOptions>>({});
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());

  // Until changed, print only what's missing if you keep a collection here, else everything.
  const options: ProxyOptions = { missingOnly: !!owned?.size, sideboard: false, basics: false, backs: true, ...choice };
  const set = (k: keyof ProxyOptions) => (v: boolean) => setChoice((c) => ({ ...c, [k]: v }));

  const list = useMemo(
    () => (main.entries && side.entries && owned ? proxyList(main.entries, side.entries, owned, options) : undefined),
    // options is a fresh object each render: depend on its values.
    [main.entries, side.entries, owned, options.missingOnly, options.sideboard, options.basics, options.backs],
  );
  const sheets = useMemo(() => pages(list?.cards ?? []), [list]);

  if (deck === undefined) return null;
  if (deck === null)
    return (
      <p className="text-soft">
        That deck doesn't exist. <Link to="/">Back to your decks</Link>
      </p>
    );

  const error = main.error ?? side.error;
  const urls = new Set((list?.cards ?? []).map((c) => printImage(c.image)));
  const waiting = [...urls].filter((u) => !loaded.has(u)).length;
  const done = (url: string) => setLoaded((s) => (s.has(url) ? s : new Set(s).add(url)));
  const fronts = (list?.cards ?? []).filter((c) => !c.back).length;
  const hasBacks = [...(main.entries ?? []), ...(side.entries ?? [])].some((e) => e.card?.backImage);

  return (
    <div>
      <style>{PRINT_CSS}</style>
      <div className="mb-6 flex flex-col gap-4 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <Link to={`/decks/${deck.id}`} className="text-soft">
            ← Back to deck
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!sheets.length || waiting > 0}
            className="min-h-11 cursor-pointer rounded-full border-0 bg-bone px-5 font-semibold text-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            {waiting > 0 && sheets.length ? `Loading pictures… ${urls.size - waiting} of ${urls.size}` : 'Print'}
          </button>
        </div>
        <div>
          <h1 className="m-0 font-display text-[clamp(32px,5vw,56px)] font-extrabold leading-none tracking-tight">{`Proxies for ${deck.name}`}</h1>
          <p className="m-0 mt-2 max-w-[640px] text-soft">
            Print at 100% scale, not “fit to page”, and each card comes out real size. Cut along the edges and slip each one into a sleeve in front of a basic land to playtest
            on paper while you wait for the real cards.
          </p>
        </div>
        <div className="flex flex-wrap gap-x-6">
          <Toggle label="Only cards I don't own" checked={options.missingOnly} onChange={set('missingOnly')} />
          <Toggle label="Sideboard too" checked={options.sideboard} onChange={set('sideboard')} />
          <Toggle label="Basic lands" checked={options.basics} onChange={set('basics')} />
          {hasBacks && <Toggle label="Backs of double-faced cards" checked={options.backs} onChange={set('backs')} />}
        </div>
        {error && (
          <p role="alert" className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">
            {`Couldn't reach Scryfall: ${error}`}
          </p>
        )}
        {list && (
          <p className="m-0 text-soft">
            {sheets.length
              ? `${plural(fronts, 'card')} on ${plural(sheets.length, 'page')}.`
              : options.missingOnly
                ? 'You own every card this deck needs. Nothing to print.'
                : 'Nothing to print with these choices.'}
            {list.noImage.length > 0 && ` No picture for ${list.noImage.join(', ')}, so ${list.noImage.length === 1 ? 'it is' : 'they are'} left out.`}
          </p>
        )}
        {!list && !error && <p className="m-0 text-muted">Loading cards…</p>}
      </div>

      <div className="flex flex-col items-center gap-6 print:block">
        {sheets.map((sheet, p) => (
          <section key={p} aria-label={`Page ${p + 1}`} className="w-full max-w-[189mm] rounded-lg bg-white p-3 print:w-[189mm] print:max-w-none print:rounded-none print:p-0" style={{ breakAfter: p < sheets.length - 1 ? 'page' : undefined }}>
            <div className="grid grid-cols-3">
              {sheet.map((c, i) => {
                const url = printImage(c.image);
                return (
                  <img
                    key={p * PER_PAGE + i}
                    src={url}
                    alt={c.back ? `${c.name} (back)` : c.name}
                    onLoad={() => done(url)}
                    // No larger scan: fall back to the usual one.
                    onError={(e) => (e.currentTarget.src !== c.image ? (e.currentTarget.src = c.image) : done(url))}
                    className="block aspect-[63/88] w-full object-cover print:h-[88mm] print:w-[63mm]"
                  />
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
