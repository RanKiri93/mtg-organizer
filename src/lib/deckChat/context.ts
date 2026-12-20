// What the deck chat tells the model about the deck: the lists with card
// text, the player's notes, and the numbers the app already computes. Also the
// shorter prompt handed to claude.ai or ChatGPT for people without an API key.
import type { Deck } from '../../data/db';
import type { DeckEntry } from '../parseDeck';
import { diffDeck, type Board } from '../deckDiff';
import { castability } from '../castability';
import { landAdvice, landCount } from '../landCount';
import { manaBase } from '../manaBase';
import { COLORS, colorPips, isLand, keyNumbers, manaCurve, primaryType, type ResolvedEntry } from '../stats';
import type { Card } from '../scryfall';
import { against, byGame, byOpponent, byStart, formatRecord, record } from '../matches';
import { SLOT_NAMES, deckCost, fillSlots } from '../buildPlan';

export type DeckMeta = Pick<Deck, 'name' | 'format' | 'archetype' | 'description' | 'gamePlan' | 'mulligan' | 'sideboardGuides' | 'matches' | 'status' | 'brief'>;

const pct = (p: number) => `${Math.round(p * 100)}%`;
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' / ').trim();
const formatName = (f: string) => (f === 'other' ? 'no specific format' : f[0].toUpperCase() + f.slice(1));

/** "4 Lightning Bolt {R} · Instant · Lightning Bolt deals 3 damage to any target." */
export function cardLine(quantity: number, name: string, card?: Card, withText = true): string {
  if (!card) return `${quantity} ${name} (card not found)`;
  const parts = [`${quantity} ${name}`, card.manaCost || null, card.typeLine];
  if (card.power !== undefined && card.toughness !== undefined) parts.push(`${card.power}/${card.toughness}`);
  if (card.loyalty) parts.push(`loyalty ${card.loyalty}`);
  if (withText && card.oracleText) parts.push(oneLine(card.oracleText));
  return parts.filter(Boolean).join(' · ');
}

function listText(entries: ResolvedEntry[], withText: boolean): string {
  // Group like a decklist: creatures, spells…, lands last.
  const groups = new Map<string, ResolvedEntry[]>();
  for (const e of entries.filter((x) => x.quantity > 0)) {
    const t = primaryType(e.card);
    groups.set(t, [...(groups.get(t) ?? []), e]);
  }
  const order = [...groups.keys()].sort((a, b) => (a === 'Land' ? 1 : b === 'Land' ? -1 : 0));
  return order
    .map((t) => {
      const es = groups.get(t)!;
      return `${t} (${es.reduce((n, e) => n + e.quantity, 0)}):\n${es.map((e) => `- ${cardLine(e.quantity, e.name, e.card, withText)}`).join('\n')}`;
    })
    .join('\n');
}

/** The deck's notes as the chat sees them. Also kept with the chat, to tell it when they change. */
export function notesText(meta: DeckMeta): string {
  const out: string[] = [];
  const brief = briefText(meta);
  if (brief) out.push(brief);
  if (meta.archetype) out.push(`Archetype: ${meta.archetype}`);
  if (meta.description) out.push(`Description: ${meta.description}`);
  if (meta.gamePlan) out.push(`Game plan (player's notes): ${meta.gamePlan}`);
  if (meta.mulligan) out.push(`Mulligan notes: ${meta.mulligan}`);
  for (const g of meta.sideboardGuides) {
    const ins = g.in.map((e) => `+${e.quantity} ${e.name}`).join(', ');
    const outs = g.out.map((e) => `−${e.quantity} ${e.name}`).join(', ');
    out.push(`Sideboard plan vs ${g.opponent || 'unnamed matchup'}: ${[ins, outs].filter(Boolean).join('; ') || 'no swaps'}${g.notes ? `. Notes: ${g.notes}` : ''}`);
  }
  if (meta.matches?.length)
    out.push(`Match record (wins–losses, then draws if any): ${formatRecord(record(meta.matches))} overall; ${byOpponent(meta.matches).map((r) => `${formatRecord(r)} vs ${r.opponent}`).join(', ')}.`);
  const starts = meta.matches && byStart(meta.matches);
  if (starts) out.push(`By who started game one (${starts.recorded} matches say): ${formatRecord(starts.play)} on the play, ${formatRecord(starts.draw)} on the draw.`);
  const games = meta.matches && byGame(meta.matches);
  if (games) {
    const line = (g: typeof games) => `${formatRecord(g.gameOne)} in game one, ${formatRecord(g.sideboarded)} after sideboarding`;
    const each = byOpponent(meta.matches!).flatMap((r) => {
      const g = byGame(against(meta.matches!, r.opponent));
      return g ? [`vs ${r.opponent} ${line(g)}`] : [];
    });
    out.push(`Single games won–lost: ${line(games)}${games.unknown ? ` (${games.unknown} matches left out, not saying who won game one)` : ''}. ${each.join('; ')}.`);
  }
  return out.join('\n');
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const COLOR_NAMES: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };

/** The player's brief for a deck built from scratch; '' for other decks. Part of the notes, so the chat hears when it changes. */
export function briefText(meta: DeckMeta): string {
  const b = meta.brief;
  if (!b) return '';
  if (meta.status !== 'building') return 'Built from scratch; the player has marked it as finished.';
  const budget = [b.budgetTotal !== undefined ? `whole deck at most ${usd(b.budgetTotal)}` : '', b.budgetPerCard !== undefined ? `any one card at most ${usd(b.budgetPerCard)}` : '']
    .filter(Boolean)
    .join(', ');
  const targets = fillSlots([], b.targets).map((f) => `${SLOT_NAMES[f.key]} ${f.target}`).join(', ');
  return [
    '<brief>',
    'The player is building this deck from scratch.',
    `Concept: ${b.concept ? oneLine(b.concept) : 'not written down.'}`,
    `Colours: ${b.colors.length ? b.colors.map((c) => COLOR_NAMES[c] ?? c).join(', ') : 'not decided yet.'}`,
    `Budget: ${budget || 'none set'}. Copies the player owns ${b.ownedFree ? 'are free' : 'count toward the budget'}; basic lands are free.`,
    `Slot targets: ${targets}.`,
    '</brief>',
  ].join('\n');
}

/** Where a deck being built stands: what it costs so far and how full each slot is. '' for other decks. */
export function buildStatus(meta: DeckMeta, main: ResolvedEntry[], side: ResolvedEntry[], owned?: Map<string, number>): string {
  const b = meta.brief;
  if (!b || meta.status !== 'building') return '';
  const { cost, unpriced } = deckCost([...main, ...side].filter((e) => e.quantity > 0), owned, b.ownedFree);
  const slots = fillSlots(main, b.targets, b.placed).map((f) => `${SLOT_NAMES[f.key]} ${f.count}/${f.target}`).join(', ');
  return [
    `Cost of cards to buy so far: ${usd(cost)}${b.budgetTotal !== undefined ? ` of ${usd(b.budgetTotal)}` : ''}${unpriced ? ` (${unpriced} unpriced)` : ''}.`,
    `Slots (cards now/target, sorted by the app from type and text): ${slots}.`,
  ].join('\n');
}

/** The app's own numbers for the main deck. `iterations` trades accuracy for speed in the castability simulation. */
export function statsText(main: ResolvedEntry[], format: string, iterations = 600): string {
  const live = main.filter((e) => e.quantity > 0);
  const k = keyNumbers(live);
  const lines = [
    `Main deck: ${k.size} cards, ${k.lands} lands, average mana value ${k.avgMv.toFixed(2)} (non-land cards).`,
    `Mana curve (non-land cards by mana value): ${manaCurve(live).map((b) => `${b.label}: ${b.count}`).join(', ')}.`,
    `Keepable opening hands (2–5 lands in 7): ${pct(k.keepable)}. Flood risk (7+ lands in the first 12 cards): ${pct(k.flood)}.`,
  ];
  const pips = colorPips(live);
  const used = COLORS.filter((c) => pips[c] > 0);
  if (used.length) lines.push(`Colored pips: ${used.map((c) => `${c} ${pips[c]}`).join(', ')}.`);
  const lc = landCount(live, format);
  if (lc) {
    const mdfc = lc.mdfcs ? ` plus ${lc.mdfcs} modal double-faced spell(s) with a land back` : '';
    lines.push(
      `Land count check (Frank Karsten's formula from average mana value and ${lc.accel} cheap ramp/draw spells): ${lc.lands} lands${mdfc}; typical for this curve is ${lc.low}–${lc.high}. ${landAdvice(lc) ?? 'Looks right.'}${lc.allowance ? ` ${lc.allowance}.` : ''}`,
    );
  }
  const sources = manaBase(live);
  if (sources.length)
    lines.push(
      `Colored sources vs Karsten's targets for 90% on curve: ${sources.map((r) => `${r.color} ${r.sources}/${r.need}${r.sources < r.need ? ` (short; hardest: ${r.card} ${r.cost ?? ''})` : ''}`).join(', ')}.`,
    );
  const weak = castability(live, { iterations }).filter((r) => r.onCurve < 0.9).slice(0, 8);
  lines.push(
    weak.length
      ? `Spells castable on curve less than 90% of the time (simulated, given every land drop): ${weak.map((r) => `${r.name} ${r.cost} turn ${r.turn}: ${pct(r.onCurve)}`).join('; ')}.`
      : 'Every spell is castable on curve at least 90% of the time (simulated, given every land drop).',
  );
  return lines.join('\n');
}

/** The full picture, sent with the first message of a conversation. */
export function deckSnapshot(meta: DeckMeta, main: ResolvedEntry[], side: ResolvedEntry[], owned?: Map<string, number>): string {
  const notes = notesText(meta);
  const empty = !main.some((e) => e.quantity > 0);
  return [
    `<deck name="${meta.name.replace(/"/g, "'")}" format="${formatName(meta.format)}">`,
    empty ? 'Main deck: empty so far.' : `Main deck:\n${listText(main, true)}`,
    side.some((e) => e.quantity > 0) ? `Sideboard:\n${listText(side, true)}` : 'Sideboard: none.',
    notes ? `Notes:\n${notes}` : '',
    empty ? '' : `Stats:\n${statsText(main, meta.format)}`,
    buildStatus(meta, main, side, owned),
    '</deck>',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * What changed since the last message: card changes with text for anything
 * new and fresh stats, and the notes when they changed (`notesBefore` is the
 * notes as last sent; undefined skips that check). null when nothing did.
 */
export function deckUpdate(
  meta: DeckMeta,
  before: { main: DeckEntry[]; side: DeckEntry[] },
  main: ResolvedEntry[],
  side: ResolvedEntry[],
  notesBefore?: string,
  owned?: Map<string, number>,
): string | null {
  const now = { main: main.filter((e) => e.quantity > 0), side: side.filter((e) => e.quantity > 0) };
  const changes = diffDeck(before, now);
  const notes = notesText(meta);
  const notesChanged = notesBefore !== undefined && notesBefore !== notes;
  if (!changes.length && !notesChanged) return null;
  const notesLine = notesChanged ? `The player's notes changed (they may have applied one of your proposals). Notes now:\n${notes || 'none.'}` : '';
  if (!changes.length) return ['<deck_update>', notesLine, '</deck_update>'].join('\n');
  const known = new Set([...before.main, ...before.side].map((e) => e.name));
  const cards = new Map([...main, ...side].map((e) => [e.name, e.card]));
  const label = (b: Board) => (b === 'main' ? 'main deck' : 'sideboard');
  const added = [...new Set(changes.filter((c) => c.delta > 0 && !known.has(c.name)).map((c) => c.name))];
  return [
    '<deck_update>',
    `The player changed the deck since the last message (unsaved edits count): ${changes.map((c) => `${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)} ${c.name} (${label(c.board)})`).join(', ')}.`,
    added.length ? `New cards:\n${added.map((n) => `- ${cardLine(1, n, cards.get(n)).replace(/^1 /, '')}`).join('\n')}` : '',
    notesLine,
    `Stats now:\n${statsText(main, meta.format)}`,
    buildStatus(meta, main, side, owned),
    '</deck_update>',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * A prompt to paste into claude.ai or ChatGPT. Without card text (both know
 * the cards) so it usually fits in a link.
 */
export function handoffPrompt(meta: DeckMeta, main: ResolvedEntry[], side: ResolvedEntry[]): string {
  const live = main.filter((e) => e.quantity > 0);
  const plain = (es: ResolvedEntry[]) => es.filter((e) => e.quantity > 0).map((e) => `${e.quantity} ${e.name}`).join('\n');
  const notes = notesText(meta);
  const spells = live.filter((e) => !isLand(e.card));
  return [
    `I'd like to talk through my Magic: The Gathering deck "${meta.name}" (${formatName(meta.format)}). Here's the list and some numbers my deck tool computed. Start with your overall read: what the deck is trying to do, its strengths and weak spots. Then ask me what I'd like to work on. If you suggest changes, keep the deck legal in the format and say what each change is for.`,
    `Main deck (${live.reduce((n, e) => n + e.quantity, 0)}):\n${plain(live)}`,
    side.some((e) => e.quantity > 0) ? `Sideboard:\n${plain(side)}` : '',
    notes ? `My notes:\n${notes}` : '',
    spells.length ? `Stats:\n${statsText(live, meta.format, 300)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
