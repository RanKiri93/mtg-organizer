import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { TRASH_DAYS } from '../data/trash';
import { addToWishlist, copyDeck, deleteDeck, saveDeckList, updateDeck, useCard, useDeck, useOwnedMap, useResolvedEntries } from '../data/repo';
import { countCards, withoutEmpty } from '../lib/deckDiff';
import { checkDeck, problems } from '../lib/legality';
import { loadGame } from '../lib/game/keptGame';
import { storePlaytest } from '../lib/keptPlaytest';
import { loadMatch } from '../lib/liveMatch';
import { staleLines } from '../lib/guides';
import { isBasicLand } from '../lib/wishlist';
import { curveCounts, isLand, keyNumbers, type ResolvedEntry } from '../lib/stats';
import { Chip } from '../components/ui';
import { CurvePanel, KeyStats } from '../components/deck/DeckStats';
import { DrawSimulator } from '../components/deck/DrawSimulator';
import { SideboardGuides } from '../components/deck/SideboardGuides';
import { StrategyNotes } from '../components/deck/StrategyNotes';
import { Decklist } from '../components/deck/Decklist';
import { ChangesBar, type BuyLine } from '../components/deck/ChangesBar';
import { History } from '../components/deck/History';
import { MatchLog } from '../components/deck/MatchLog';
import { ManaBase } from '../components/deck/ManaBase';
import { DeckChat } from '../components/deck/DeckChat';
import { BuildBrief } from '../components/deck/BuildBrief';
import { ExportMenu } from '../components/deck/ExportMenu';
import { DeckMenu } from '../components/deck/DeckMenu';
import { EditorProvider, useDeckEditorState, useEditorShortcuts, type HoverChange } from '../components/deck/editor';
import { ManaRing, colorShares, deckThemeVars, useArtColor } from '../components/deck/palette';

const total = (es: { quantity: number }[]) => es.reduce((n, e) => n + e.quantity, 0);
const nonEmpty = (es: ResolvedEntry[]) => es.filter((e) => e.quantity > 0);

/** The main deck as it would be after the hovered +1 / −1 / move. */
function applyHover(main: ResolvedEntry[], side: ResolvedEntry[], h: HoverChange | null): ResolvedEntry[] | undefined {
  if (!h) return undefined;
  if (h.board === 'main') return main.map((e) => (e.name === h.name ? { ...e, quantity: Math.max(0, e.quantity + h.delta) } : e));
  if (h.moveTo === 'main') {
    const from = side.find((e) => e.name === h.name);
    if (!from) return undefined;
    const hit = main.some((e) => e.name === h.name);
    return hit ? main.map((e) => (e.name === h.name ? { ...e, quantity: e.quantity + 1 } : e)) : [...main, { ...from, quantity: 1 }];
  }
  return undefined;
}

/** Keyed by deck, so going straight from one deck to another (a fresh copy, say) starts clean. */
export function DeckPage() {
  const { id } = useParams();
  return <DeckView key={id} id={id} />;
}

function DeckView({ id }: { id: string | undefined }) {
  const deck = useDeck(id);
  const navigate = useNavigate();
  const editor = useDeckEditorState(id, deck);
  const [chatOpen, setChatOpen] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const closeChat = useCallback(() => setChatOpen(false), []);
  const dirty = !!editor?.dirty;

  const saved = useResolvedEntries(deck?.main);
  const main = useResolvedEntries(editor?.lists.main);
  const side = useResolvedEntries(editor?.lists.side);
  const liveMain = useMemo(() => main.entries && nonEmpty(main.entries), [main.entries]);
  const liveSide = useMemo(() => side.entries && nonEmpty(side.entries), [side.entries]);
  const cover = useCard(deck?.coverCard);
  const owned = useOwnedMap();
  const artColor = useArtColor(cover?.artCrop);
  const unfinished = useMemo(() => !!id && !!loadGame(id), [id]);

  useEditorShortcuts(editor);

  // Unsaved edits wait on this device, so leaving is fine. Ask only before this deck's other pages
  // (playtest, sheets, edit list), which use the saved list, or when the browser couldn't keep the edits.
  const kept = !!editor?.kept;
  const copied = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !copied.current && currentLocation.pathname !== nextLocation.pathname && (!kept || nextLocation.pathname.startsWith(`/decks/${id}/`)),
  );
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    const question = kept
      ? 'That page uses the deck as you last saved it, without your unsaved changes. They will still be here when you come back. Continue?'
      : 'Discard your unsaved deck changes?';
    if (confirm(question)) blocker.proceed();
    else blocker.reset();
  }, [blocker, kept]);
  useEffect(() => {
    if (!dirty || kept) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, kept]);

  const shares = useMemo(() => (liveMain ? colorShares(liveMain) : []), [liveMain]);
  const theme = useMemo(() => deckThemeVars(shares, artColor), [shares, artColor]);
  const colors = useMemo(() => [...new Set((liveMain ?? []).flatMap((e) => e.card?.colorIdentity ?? []))].sort((a, b) => 'WUBRG'.indexOf(a) - 'WUBRG'.indexOf(b)), [liveMain]);

  if (deck === undefined || !editor) return null;
  if (deck === null)
    return (
      <p className="text-soft">
        That deck doesn't exist. <Link to="/">Back to your decks</Link>
      </p>
    );

  const mainCount = total(deck.main);
  const sideCount = total(deck.side);
  const error = main.error ?? side.error;
  const missing = [...new Set([...main.missing, ...side.missing])];
  const ready = liveMain && liveSide && main.entries && side.entries && saved.entries;
  const checks = ready ? checkDeck(liveMain, liveSide, deck.format) : [];
  const issues = problems(checks);

  const remove = async () => {
    if (!confirm(`Delete “${deck.name}”? You can restore it from Recently deleted on this device for ${TRASH_DAYS} days.`)) return;
    await deleteDeck(deck.id);
    storePlaytest(deck.id, undefined);
    navigate('/', { state: { deleted: deck.id } });
  };

  // Save-bar figures: price change, cards to buy, and plans this change would break.
  const prices = new Map([...(main.entries ?? []), ...(side.entries ?? [])].map((e) => [e.name, e.card?.priceUsd]));
  const priceDelta = editor.changes.reduce((n, c) => n + (prices.get(c.name) ?? 0) * c.delta, 0);
  const before = countCards([...deck.main, ...deck.side]);
  const after = countCards([...editor.lists.main, ...editor.lists.side]);
  const toBuy: BuyLine[] = [...after]
    .map(([key, { name, quantity }]) => ({ name, quantity: quantity - Math.max(before.get(key)?.quantity ?? 0, owned?.get(key) ?? 0), price: prices.get(name) }))
    .filter((b) => b.quantity > 0);
  // What the wish-list checkbox would add: the cards to buy, minus basic lands.
  const cardsByName = new Map([...(main.entries ?? []), ...(side.entries ?? [])].map((e) => [e.name, e.card]));
  const wishLines = toBuy
    .filter((b) => !isBasicLand(b.name, cardsByName.get(b.name)))
    .map((b) => ({ name: b.name, quantity: b.quantity, priceEur: cardsByName.get(b.name)?.priceEur, priceUsd: cardsByName.get(b.name)?.priceUsd }));
  const cleanDraft = { main: withoutEmpty(editor.lists.main), side: withoutEmpty(editor.lists.side) };
  const staleGuides = deck.sideboardGuides.filter((g) => !staleLines(g, deck.main, deck.side).length && staleLines(g, cleanDraft.main, cleanDraft.side).length).map((g) => g.opponent);

  const onSave = async (note: string, wish: boolean) => {
    if (!editor.draft || !liveMain) return;
    if (wish) await addToWishlist(deck.id, wishLines);
    // A deck started empty gets its cover the first time it has cards: the biggest spell, as on import.
    const biggest = liveMain.filter((e) => e.card && !isLand(e.card)).sort((a, b) => b.card!.cmc - a.card!.cmc || b.quantity - a.quantity)[0] ?? liveMain[0];
    const details = deck.coverCard ? {} : { coverCard: biggest?.name };
    await saveDeckList(deck.id, editor.draft.lists, note, details, { swaps: editor.draft.swaps, stats: { ...keyNumbers(liveMain), curve: curveCounts(liveMain) } });
    editor.discard();
  };

  // Unsaved edits go into the copy, as its first change; this deck keeps its saved list.
  const onCopy = async (name: string) => {
    const copyId = await copyDeck(deck.id, name);
    if (dirty && editor.draft) await saveDeckList(copyId, editor.draft.lists, '', {}, { swaps: editor.draft.swaps, ...(liveMain && { stats: { ...keyNumbers(liveMain), curve: curveCounts(liveMain) } }) });
    copied.current = true;
    // They live in the copy now.
    editor.discard();
    navigate(`/decks/${copyId}`);
    window.scrollTo(0, 0);
  };

  return (
    <EditorProvider value={editor}>
      {/* With the chat open on a wide screen, the page makes room for it instead of hiding under it. */}
      <div className={`flex flex-col gap-4 transition-[padding] duration-300 ${chatOpen ? 'lg:pr-[456px]' : ''}`} style={{ ...(theme as CSSProperties), ['--chat-inset' as string]: chatOpen ? '440px' : '0px' }}>
        <section className="relative flex min-h-[360px] items-end overflow-hidden rounded-[var(--radius-hero)] bg-raised sm:min-h-[440px]">
          {cover?.artCrop && (
            <motion.img
              key={cover.artCrop}
              src={cover.artCrop}
              alt={`${cover.name}, art by ${cover.artist ?? 'unknown artist'}`}
              className="absolute inset-0 h-full w-full object-cover object-[center_30%]"
              initial={{ opacity: 0, scale: 1.06 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 1.1, ease: 'easeOut' }}
            />
          )}
          {/* The scrim fades into a dark tint of the art's own color, so each hero blends into its picture. */}
          <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, transparent 35%, color-mix(in oklab, var(--deck-art) 22%, rgb(14 15 18 / 0.92)) 100%)' }} />
          <div className="absolute inset-x-0 bottom-0 h-1.5" style={{ background: 'var(--deck-stripe)' }} aria-hidden="true" />
          <div className="relative flex w-full flex-wrap items-end justify-between gap-6 p-6 sm:p-8">
            <div>
              <div className="mb-3.5 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-bone/15 px-2.5 py-1 backdrop-blur-md">
                  <ManaRing shares={shares} size={22} />
                </span>
                <Chip>{deck.format[0].toUpperCase() + deck.format.slice(1)}</Chip>
                {deck.archetype && <Chip>{deck.archetype}</Chip>}
                {deck.status === 'building' && <span className="rounded-full bg-warn-bg/90 px-3 py-1.5 text-[13px] font-semibold text-warn backdrop-blur-md">Building</span>}
                <Chip>{sideCount ? `${mainCount} + ${sideCount}` : mainCount}</Chip>
                {ready &&
                  (issues.length ? (
                    // A button, not a tooltip, so the list can be read on a phone too.
                    <button
                      type="button"
                      aria-expanded={showIssues}
                      aria-controls="deck-issues"
                      onClick={() => setShowIssues((o) => !o)}
                      className="cursor-pointer rounded-full border-0 bg-minus-bg/90 px-3 py-1.5 text-[13px] font-semibold text-minus backdrop-blur-md hover:bg-minus-bg"
                    >
                      {`${issues.length} issue${issues.length === 1 ? '' : 's'} ${showIssues ? '▴' : '▾'}`}
                    </button>
                  ) : (
                    <span title="Deck size, copy limits and format legality all check out" className="rounded-full bg-plus-bg/90 px-3 py-1.5 text-[13px] font-semibold text-plus backdrop-blur-md">
                      Legal
                    </span>
                  ))}
              </div>
              {showIssues && issues.length > 0 && (
                <ul id="deck-issues" className="m-0 mb-3.5 flex max-w-[640px] list-none flex-wrap gap-1.5 p-0 text-[13px]">
                  {issues.map((p) => (
                    <li key={p.text} className={`rounded-2xl px-3 py-1 backdrop-blur-md ${p.severity === 'error' ? 'bg-minus-bg/90 text-minus' : 'bg-warn-bg/90 text-warn'}`}>
                      {p.detail && p.detail !== 'format' ? `${p.text} (${p.detail})` : p.text}
                    </li>
                  ))}
                </ul>
              )}
              <h1 className="m-0 font-display text-[clamp(44px,7vw,88px)] font-extrabold leading-[0.95] tracking-tight">{deck.name}</h1>
              {deck.description && <p className="m-0 mt-3 max-w-[520px] text-soft">{deck.description}</p>}
            </div>
            <div className="flex flex-wrap gap-2.5">
              {loadMatch(deck.id) && (
                <Link to={`/decks/${deck.id}/match`} className="inline-flex min-h-11 items-center rounded-full bg-plus px-5 text-[15px] font-semibold text-ink no-underline">
                  Resume match
                </Link>
              )}
              <Link to={`/decks/${deck.id}/playtest`} className="inline-flex min-h-11 items-center rounded-full bg-bone px-5 text-[15px] font-semibold text-ink no-underline hover:bg-white">
                Playtest
              </Link>
              <Link to={`/decks/${deck.id}/vs`} className="inline-flex min-h-11 items-center rounded-full border border-bone/40 bg-ink/40 px-5 text-[15px] font-semibold text-bone no-underline backdrop-blur-md hover:bg-bone/10">
                {unfinished ? 'Resume vs Claude' : 'Play vs Claude'}
              </Link>
              <Link to={`/decks/${deck.id}/edit`} className="inline-flex min-h-11 items-center rounded-full border border-bone/40 bg-ink/40 px-5 text-[15px] font-semibold text-bone no-underline backdrop-blur-md hover:bg-bone/10">
                Edit list
              </Link>
              <ExportMenu deck={deck} />
              <label className="sr-only" htmlFor="cover-art">
                Cover art
              </label>
              <select
                id="cover-art"
                className="min-h-11 max-w-56 cursor-pointer rounded-full border border-bone/40 bg-ink/40 px-4 text-[15px] text-bone backdrop-blur-md"
                value={deck.coverCard ?? ''}
                onChange={(e) => updateDeck(deck.id, { coverCard: e.target.value })}
              >
                {deck.main.map((e) => (
                  <option key={e.name} value={e.name}>
                    {`Art: ${e.name}`}
                  </option>
                ))}
              </select>
              <DeckMenu deck={deck} dirty={dirty} onCopy={onCopy} onDelete={remove} />
            </div>
          </div>
        </section>

        {(error || missing.length > 0) && (
          <p role="alert" className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">
            {error ? `Couldn't reach Scryfall: ${error}` : `Scryfall doesn't recognise: ${missing.join(', ')}. Fix them in Edit list.`}
          </p>
        )}

        {ready ? (
          <>
            <BuildBrief deck={deck} main={liveMain} side={liveSide} owned={owned} dirty={dirty} />
            <KeyStats entries={liveMain} preview={applyHover(liveMain, liveSide, editor.hover)} format={deck.format} />
            <div className="flex flex-wrap gap-4">
              <CurvePanel entries={liveMain} preview={applyHover(liveMain, liveSide, editor.hover)} />
              <DrawSimulator deckId={deck.id} main={liveMain} side={liveSide} guides={deck.sideboardGuides} />
            </div>
            <div className="flex flex-wrap gap-4">
              <SideboardGuides deck={deck} />
              <StrategyNotes deck={deck} />
            </div>
            <MatchLog key={deck.id} deck={deck} />
            <Decklist deckId={deck.id} main={main.entries!} side={side.entries!} owned={owned} format={deck.format} colors={colors} />
            <ManaBase entries={liveMain} format={deck.format} colors={colors} owned={owned} />
            <DeckChat deck={deck} main={liveMain} side={liveSide} owned={owned} open={chatOpen} onClose={closeChat} />
            {!chatOpen && (
              <button
                type="button"
                aria-controls="deck-chat"
                aria-expanded={false}
                title="Discuss the deck with AI"
                onClick={() => setChatOpen(true)}
                className="fixed right-0 top-1/2 z-30 flex -translate-y-1/2 cursor-pointer flex-col items-center gap-2 rounded-l-2xl border border-r-0 border-line bg-raised/95 px-2 py-4 text-[13px] font-semibold text-bone shadow-[-8px_0_24px_rgba(0,0,0,0.4)] backdrop-blur-md hover:bg-raised"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                <span className="[writing-mode:vertical-rl] rotate-180">Ask AI</span>
              </button>
            )}
            <History deck={deck} />
          </>
        ) : (
          <p className="text-muted">Loading cards…</p>
        )}

        {/* Room so the changes bar never covers the end of the page. */}
        {dirty && <div aria-hidden="true" className="h-48" />}
        <AnimatePresence>
          {dirty && ready && (
            <ChangesBar
              before={keyNumbers(saved.entries!)}
              after={keyNumbers(liveMain)}
              counts={{ main: [mainCount, total(cleanDraft.main)], side: [sideCount, total(cleanDraft.side)] }}
              problems={issues}
              staleGuides={staleGuides}
              priceDelta={priceDelta}
              toBuy={toBuy}
              wishCount={wishLines.reduce((n, l) => n + l.quantity, 0)}
              onSave={onSave}
            />
          )}
        </AnimatePresence>
      </div>
    </EditorProvider>
  );
}
