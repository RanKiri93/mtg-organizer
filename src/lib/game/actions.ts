// Moves Claude proposes, how they change the game once you accept them, and
// the soft checks that flag a move as probably illegal (honor system: you decide).
import {
  addCounters,
  addLog,
  cardsOf,
  checkDeaths,
  createToken,
  damage,
  declareAttackers,
  declareBlocks,
  draw,
  enterBattlefield,
  isCreature,
  isLandCard,
  moveCard,
  playLand,
  putOnBottom,
  putOnTop,
  resolveSpell,
  revealUntil,
  setLife,
  shuffleLibrary,
  tap,
  type CardDb,
  type CardFilter,
  type GameState,
  type RestTo,
  type GZone,
  type Side,
} from './engine';

/** "me" is Claude, "opponent" is you; anything else is a card id. */
export type Target = string;

export interface Effect {
  kind: 'damage' | 'life' | 'destroy' | 'exile' | 'bounce' | 'move' | 'draw' | 'discard' | 'mill' | 'counters' | 'token' | 'tap' | 'untap' | 'search' | 'reveal_until' | 'look';
  target: Target | null;
  amount: number | null;
  /** For move: the zone. */
  zone: GZone | null;
  /** For token: its name; for search: the card name to find in Claude's library. */
  name: string | null;
  power: number | null;
  toughness: number | null;
  tapped: boolean | null;
  /** For reveal_until: the kind of card to stop at. */
  filter: CardFilter | null;
  /** For reveal_until: where the other revealed cards go. */
  rest: RestTo | null;
}

/** Where arrange puts a card. Library top moves are listed top first. */
export type Destination = 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'library_top' | 'library_bottom';

export type AiAction =
  | { type: 'play_land'; card_id: string; enters_tapped: boolean; say: string; plan: string }
  | { type: 'cast_spell'; card_id: string; tap_ids: string[]; targets: string; effects: Effect[]; say: string; plan: string }
  | { type: 'use_ability'; card_id: string; tap_self: boolean; sacrifice_self: boolean; tap_ids: string[]; effects: Effect[]; say: string; plan: string }
  | { type: 'attack'; attacker_ids: string[]; say: string; plan: string }
  | { type: 'block'; blocks: { blocker_id: string; attacker_id: string }[]; say: string; plan: string }
  | { type: 'arrange'; moves: { card_id: string; to: Destination }[]; say: string; plan: string }
  | { type: 'pass'; say: string; plan: string };

/** "resolve": Claude finishes an effect that showed it cards (scry, Impulse, Brainstorm). */
export type Window = 'main' | 'block' | 'respond' | 'resolve';

const side = (t: Target | null): Side | null => (t === 'me' ? 'ai' : t === 'opponent' ? 'you' : null);

function applyEffect(g: GameState, e: Effect, db: CardDb): GameState {
  const who = side(e.target);
  const card = e.target && !who ? g.cards.find((c) => c.id === e.target) : undefined;
  const n = e.amount ?? 1;
  switch (e.kind) {
    case 'damage':
      return who ? damage(g, who, n, db) : card ? damage(g, card.id, n, db) : g;
    case 'life':
      return who ? setLife(g, who, g.players[who].life + (e.amount ?? 0)) : g;
    case 'destroy':
      return card ? moveCard(g, card.id, 'graveyard') : g;
    case 'exile':
      return card ? moveCard(g, card.id, 'exile') : g;
    case 'bounce':
      return card ? moveCard(g, card.id, 'hand') : g;
    case 'move':
      if (!card || !e.zone) return g;
      return e.zone === 'battlefield' ? enterBattlefield(g, card.id, db, !!e.tapped) : moveCard(g, card.id, e.zone);
    case 'draw':
      return who ? draw(g, who, n) : g;
    case 'mill': {
      if (!who) return g;
      let next = g;
      for (const c of cardsOf(g, who, 'library').slice(0, n)) next = moveCard(next, c.id, 'graveyard');
      return next;
    }
    case 'discard': {
      // Claude names the cards it discards by id; for you, it can only ask (random discard isn't modelled).
      return card && card.zone === 'hand' ? moveCard(g, card.id, 'graveyard') : g;
    }
    case 'counters':
      return card ? checkDeaths(addCounters(g, card.id, e.amount ?? 1), db) : g;
    case 'token': {
      let next = g;
      for (let i = 0; i < Math.max(1, n); i++) next = createToken(next, who ?? 'ai', { name: e.name ?? 'Token', power: e.power ?? 1, toughness: e.toughness ?? 1, type: 'Token Creature' }, !!e.tapped);
      return next;
    }
    case 'tap':
    case 'untap':
      return card ? tap(g, card.id, e.kind === 'tap') : g;
    case 'search': {
      const found = e.name && cardsOf(g, 'ai', 'library').find((c) => c.name.toLowerCase() === e.name!.toLowerCase());
      if (!found) return addLog(g, 'ai', `searches for ${e.name ?? 'a card'} but finds none.`);
      const zone = e.zone ?? 'hand';
      // "library" means: shuffle, then put the card on top (Treefolk Harbinger, Worldly Tutor).
      if (zone === 'library') return putOnTop(shuffleLibrary(g, 'ai'), found.id);
      const next = zone === 'battlefield' ? enterBattlefield(g, found.id, db, !!e.tapped) : moveCard(g, found.id, zone);
      return shuffleLibrary(next, 'ai');
    }
    case 'reveal_until': {
      // Abundant Harvest, cascade: the table reveals, so nobody has to know the library order.
      const zone = e.zone ?? 'hand';
      return revealUntil(g, who ?? 'ai', db, { filter: e.filter ?? 'any', maxMv: e.amount, to: zone, tapped: !!e.tapped, rest: e.rest ?? 'bottom_random' });
    }
    case 'look': {
      // Claude sees these cards in its next request and places them with an arrange move.
      const ids = cardsOf(g, 'ai', 'library').slice(0, Math.max(0, e.amount ?? 1)).map((c) => c.id);
      const source = g.cards.find((c) => c.id === e.target)?.name ?? e.name ?? 'an effect';
      return addLog({ ...g, pending: { source, ids } }, 'ai', ids.length ? `looks at the top ${ids.length} card${ids.length === 1 ? '' : 's'} of its library.` : `is resolving ${source}.`);
    }
  }
}

/** Where arrange may take a card from: what Claude is looking at, or its own hand (Brainstorm). */
const arrangeable = (g: GameState, id: string) => {
  const c = g.cards.find((x) => x.id === id);
  return !!c && c.owner === 'ai' && ((c.zone === 'library' && !!g.pending?.ids.includes(id)) || c.zone === 'hand');
};

function arrange(g: GameState, moves: { card_id: string; to: Destination }[], db: CardDb): GameState {
  let next = g;
  const counts: Record<string, number> = {};
  const shown: string[] = [];
  // Library top: the first one listed ends up on top, so put them there last-first.
  const tops = moves.filter((m) => m.to === 'library_top').reverse();
  for (const m of [...moves.filter((m) => m.to !== 'library_top'), ...tops]) {
    if (!arrangeable(g, m.card_id)) continue;
    const name = g.cards.find((c) => c.id === m.card_id)!.name;
    if (m.to === 'library_top') next = putOnTop(next, m.card_id);
    else if (m.to === 'library_bottom') next = putOnBottom(next, m.card_id);
    else if (m.to === 'battlefield') next = enterBattlefield(next, m.card_id, db);
    else next = moveCard(next, m.card_id, m.to);
    counts[m.to] = (counts[m.to] ?? 0) + 1;
    // Hand and library stay hidden from you; the rest is public.
    if (m.to === 'graveyard' || m.to === 'exile' || m.to === 'battlefield') shown.push(`${name} ${m.to === 'battlefield' ? 'onto the battlefield' : `into ${m.to === 'exile' ? 'exile' : 'the graveyard'}`}`);
  }
  const hidden = [
    counts.hand && `${counts.hand} into its hand`,
    counts.library_top && `${counts.library_top} on top of its library`,
    counts.library_bottom && `${counts.library_bottom} on the bottom`,
  ].filter(Boolean);
  const parts = [...shown, ...hidden];
  return addLog({ ...next, pending: undefined }, 'ai', parts.length ? `puts ${parts.join(', ')}.` : 'leaves the cards where they are.');
}

const applyEffects = (g: GameState, effects: Effect[], db: CardDb) => effects.reduce((s, e) => applyEffect(s, e, db), g);
const tapAll = (g: GameState, ids: string[]) => ids.reduce((s, id) => tap(s, id, true), g);

export function applyAction(g: GameState, a: AiAction, db: CardDb): GameState {
  const name = (id: string) => g.cards.find((c) => c.id === id)?.name ?? id;
  switch (a.type) {
    case 'play_land':
      return playLand(g, a.card_id, db, a.enters_tapped);
    case 'cast_spell': {
      let next = addLog(tapAll(g, a.tap_ids), 'ai', `casts ${name(a.card_id)}${a.targets ? ` (${a.targets})` : ''}.`);
      next = resolveSpell(next, a.card_id, db);
      return applyEffects(next, a.effects, db);
    }
    case 'use_ability': {
      let next = addLog(tapAll(g, a.tap_ids), 'ai', `uses ${name(a.card_id)}: ${a.say}`);
      if (a.tap_self) next = tap(next, a.card_id, true);
      if (a.sacrifice_self) next = moveCard(next, a.card_id, 'graveyard');
      return applyEffects(next, a.effects, db);
    }
    case 'attack':
      return declareAttackers(g, a.attacker_ids);
    case 'block':
      return declareBlocks(g, a.blocks.map((b) => ({ blocker: b.blocker_id, attacker: b.attacker_id })));
    case 'arrange':
      return arrange(g, a.moves, db);
    case 'pass':
      return g;
  }
}

/** Ids a move refers to that don't exist where they should: these go straight back to Claude, not to you. */
export function badReferences(g: GameState, a: AiAction): string[] {
  const at = (id: string, zones: GZone[], owner?: Side) => {
    const c = g.cards.find((x) => x.id === id);
    return !!c && zones.includes(c.zone) && (!owner || c.owner === owner);
  };
  const bad: string[] = [];
  const need = (id: string, zones: GZone[], owner: Side | undefined, what: string) => !at(id, zones, owner) && bad.push(`${id} is not ${what}`);
  const effects = a.type === 'cast_spell' || a.type === 'use_ability' ? a.effects : [];
  if (a.type === 'play_land') need(a.card_id, ['hand'], 'ai', 'a card in your hand');
  if (a.type === 'cast_spell') need(a.card_id, ['hand'], 'ai', 'a card in your hand');
  if (a.type === 'use_ability') need(a.card_id, ['battlefield', 'graveyard', 'hand'], 'ai', 'one of your cards');
  if (a.type === 'cast_spell' || a.type === 'use_ability') for (const id of a.tap_ids) need(id, ['battlefield'], 'ai', 'a permanent you control');
  if (a.type === 'attack') for (const id of a.attacker_ids) need(id, ['battlefield'], 'ai', 'a creature you control');
  if (a.type === 'block')
    for (const b of a.blocks) {
      need(b.blocker_id, ['battlefield'], 'ai', 'a creature you control');
      need(b.attacker_id, ['battlefield'], 'you', "one of your opponent's attackers");
    }
  if (a.type === 'arrange') for (const m of a.moves) if (!arrangeable(g, m.card_id)) bad.push(`${m.card_id} is not a card you're looking at or a card in your hand`);
  for (const e of effects) if (e.target && e.target !== 'me' && e.target !== 'opponent' && !g.cards.some((c) => c.id === e.target)) bad.push(`effect target ${e.target} doesn't exist`);
  return bad;
}

/** Likely rules problems, shown next to the proposal so you can decline with a reason. */
export function warnings(g: GameState, a: AiAction, db: CardDb, window: Window): string[] {
  const w: string[] = [];
  const card = (id: string) => g.cards.find((c) => c.id === id);
  const sorcerySpeed = window !== 'main' || g.active !== 'ai';
  if (a.type === 'play_land') {
    if (g.players.ai.landPlayed) w.push('Claude already played a land this turn.');
    if (sorcerySpeed) w.push("Lands can only be played in Claude's own main phase.");
    const c = card(a.card_id);
    if (c && !isLandCard(c, db)) w.push(`${c.name} isn't a land.`);
  }
  if (a.type === 'cast_spell') {
    const c = card(a.card_id);
    const info = c && db.get(c.name);
    if (info) {
      const instant = /Instant/.test(info.typeLine) || /\bFlash\b/.test(info.oracleText);
      if (sorcerySpeed && !instant) w.push(`${info.name} can only be cast at sorcery speed.`);
      if (isLandCard(c!, db)) w.push(`${info.name} is a land: it's played, not cast.`);
      if (a.tap_ids.length < info.cmc) w.push(`It costs ${info.cmc} but only ${a.tap_ids.length} source${a.tap_ids.length === 1 ? ' is' : 's are'} tapped.`);
    }
  }
  if (a.type === 'cast_spell' || a.type === 'use_ability') {
    for (const id of a.tap_ids) if (card(id)?.tapped) w.push(`${card(id)!.name} is already tapped.`);
    if (a.type === 'use_ability' && a.tap_self && card(a.card_id)?.tapped) w.push(`${card(a.card_id)!.name} is already tapped.`);
    if (a.type === 'use_ability' && a.tap_self && card(a.card_id)?.sick && isCreature(card(a.card_id)!, db) && !/\bHaste\b/i.test(db.get(card(a.card_id)!.name)?.oracleText ?? '')) w.push(`${card(a.card_id)!.name} came in this turn and can't tap yet.`);
  }
  if (a.type === 'attack') {
    if (window !== 'main' || g.active !== 'ai') w.push("Claude can only attack on its own turn.");
    if (g.phase !== 'main1') w.push('Claude already had its combat this turn.');
    for (const id of a.attacker_ids) {
      const c = card(id);
      if (!c) continue;
      if (!isCreature(c, db)) w.push(`${c.name} isn't a creature.`);
      if (c.tapped) w.push(`${c.name} is tapped.`);
      if (c.sick && !/\bHaste\b/i.test(db.get(c.name)?.oracleText ?? '')) w.push(`${c.name} came in this turn (no haste).`);
    }
  }
  if (a.type === 'arrange' && g.pending) {
    const placed = new Set(a.moves.map((m) => m.card_id));
    const left = g.pending.ids.filter((id) => !placed.has(id)).length;
    if (left) w.push(`${left} of the cards Claude looked at ${left === 1 ? "isn't" : "aren't"} placed; ${left === 1 ? 'it stays' : 'they stay'} on top.`);
  }
  if (a.type === 'block')
    for (const b of a.blocks) {
      const c = card(b.blocker_id);
      if (c?.tapped) w.push(`${c.name} is tapped and can't block.`);
      if (c && !isCreature(c, db)) w.push(`${c.name} isn't a creature.`);
      if (!card(b.attacker_id)?.attacking) w.push(`${card(b.attacker_id)?.name ?? b.attacker_id} isn't attacking.`);
    }
  return w;
}

/** One line for the log and the proposal header. */
export function describe(g: GameState, a: AiAction): string {
  const name = (id: string) => g.cards.find((c) => c.id === id)?.name ?? id;
  switch (a.type) {
    case 'play_land':
      return `Play ${name(a.card_id)}${a.enters_tapped ? ' (tapped)' : ''}`;
    case 'cast_spell':
      return `Cast ${name(a.card_id)}${a.targets ? ` → ${a.targets}` : ''}`;
    case 'use_ability':
      return `Use ${name(a.card_id)}`;
    case 'attack':
      return a.attacker_ids.length ? `Attack with ${a.attacker_ids.map(name).join(', ')}` : 'No attack';
    case 'block':
      return a.blocks.length ? `Block: ${a.blocks.map((b) => `${name(b.blocker_id)} blocks ${name(b.attacker_id)}`).join(', ')}` : 'No blocks';
    case 'arrange': {
      // Only what you'd see across the table: public zones by name, hidden ones as counts.
      const n = (to: Destination) => a.moves.filter((m) => m.to === to).length;
      const pub = a.moves.filter((m) => m.to === 'graveyard' || m.to === 'exile' || m.to === 'battlefield').map((m) => `${name(m.card_id)} to ${m.to}`);
      const hid = [n('hand') && `${n('hand')} to hand`, n('library_top') && `${n('library_top')} on top`, n('library_bottom') && `${n('library_bottom')} on the bottom`].filter(Boolean);
      return `Finish ${g.pending?.source ?? 'resolving'}: ${[...pub, ...hid].join(', ') || 'leave them'}`;
    }
    case 'pass':
      return 'Pass';
  }
}

export function describeEffect(g: GameState, e: Effect): string {
  const t = e.target === 'me' ? 'Claude' : e.target === 'opponent' ? 'you' : (g.cards.find((c) => c.id === e.target)?.name ?? e.target ?? '');
  switch (e.kind) {
    case 'damage':
      return `${e.amount ?? 1} damage to ${t}`;
    case 'life':
      return `${t} ${(e.amount ?? 0) >= 0 ? 'gains' : 'loses'} ${Math.abs(e.amount ?? 0)} life`;
    case 'destroy':
      return `Destroy ${t}`;
    case 'exile':
      return `Exile ${t}`;
    case 'bounce':
      return `Return ${t} to hand`;
    case 'move':
      return `Move ${t} to ${e.zone}`;
    case 'draw':
      return `${t} draw${t === 'you' ? '' : 's'} ${e.amount ?? 1}`;
    case 'discard':
      return `Discard ${t}`;
    case 'mill':
      return `${t} mill${t === 'you' ? '' : 's'} ${e.amount ?? 1}`;
    case 'counters':
      return `${(e.amount ?? 1) >= 0 ? '+' : ''}${e.amount ?? 1} counter${Math.abs(e.amount ?? 1) === 1 ? '' : 's'} on ${t}`;
    case 'token':
      return `Create ${e.amount ?? 1} ${e.name ?? 'token'} ${e.power ?? 1}/${e.toughness ?? 1}${e.target === 'opponent' ? ' for you' : ''}`;
    case 'tap':
      return `Tap ${t}`;
    case 'untap':
      return `Untap ${t}`;
    case 'search':
      return `Search for ${e.name ?? 'a card'}${e.zone === 'battlefield' ? ` onto the battlefield${e.tapped ? ' tapped' : ''}` : e.zone === 'library' ? ', then put it on top' : ` into ${e.zone ?? 'hand'}`}`;
    case 'reveal_until': {
      const rest = { bottom_random: 'rest on the bottom in a random order', bottom: 'rest on the bottom', graveyard: 'rest into the graveyard', exile: 'rest into exile' }[e.rest ?? 'bottom_random'];
      return `${e.target === 'opponent' ? 'You reveal' : 'Reveal'} until a ${(e.filter ?? 'any').replace('_', ' ')} card${e.amount !== null ? ` with mana value ≤ ${e.amount}` : ''}: it goes to ${e.zone ?? 'hand'}, ${rest}`;
    }
    case 'look':
      return (e.amount ?? 1) > 0 ? `Look at the top ${e.amount ?? 1} card${(e.amount ?? 1) === 1 ? '' : 's'}, then choose` : 'Choose cards from hand next';
  }
}
