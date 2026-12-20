import { describe, expect, it, vi } from 'vitest';
import type { Card } from '../scryfall';
import type { ResolvedEntry } from '../stats';
import type { Lists } from '../draft';
import { applyChanges, changeActions, parseChanges, parseGuide, parseNotes, readProposal, runTool, type ToolEnv } from '../deckChat/tools';
import { deckSnapshot, deckUpdate, handoffPrompt, notesText, type DeckMeta } from '../deckChat/context';
import { transcript } from '../deckChat/transcript';
import { parseBlocks } from '../../components/Markdown';

const card = (over: Partial<Card>): Card => ({
  key: (over.name ?? '').toLowerCase(), id: '', oracleId: '', name: '', manaCost: '', cmc: 0, typeLine: '', oracleText: '',
  colors: [], colorIdentity: [], legalities: { modern: 'legal' }, fetchedAt: 0, ...over,
});

const CARDS: Record<string, Card> = {
  Mountain: card({ name: 'Mountain', typeLine: 'Basic Land — Mountain', oracleText: '({T}: Add {R}.)' }),
  'Lightning Bolt': card({ name: 'Lightning Bolt', cmc: 1, manaCost: '{R}', typeLine: 'Instant', oracleText: 'Lightning Bolt deals 3 damage to any target.' }),
  'Goblin Guide': card({ name: 'Goblin Guide', cmc: 1, manaCost: '{R}', typeLine: 'Creature — Goblin Scout', oracleText: 'Haste', power: '2', toughness: '2' }),
  'Monastery Swiftspear': card({ name: 'Monastery Swiftspear', cmc: 1, manaCost: '{R}', typeLine: 'Creature — Human Monk', oracleText: 'Haste\nProwess', power: '1', toughness: '2' }),
  'Banned Thing': card({ name: 'Banned Thing', cmc: 2, manaCost: '{1}{R}', typeLine: 'Sorcery', legalities: { modern: 'banned' } }),
};

const lists = (): Lists => ({
  main: [
    { name: 'Mountain', quantity: 20 },
    { name: 'Lightning Bolt', quantity: 4 },
    { name: 'Goblin Guide', quantity: 36 },
  ],
  side: [],
});

const resolveAll = (l: Lists) => ({
  main: l.main.map((e) => ({ ...e, card: CARDS[e.name] })) as ResolvedEntry[],
  side: l.side.map((e) => ({ ...e, card: CARDS[e.name] })) as ResolvedEntry[],
});

const env = (over: Partial<ToolEnv> = {}): ToolEnv => ({
  format: 'modern',
  lists,
  resolve: async (names) => new Map(names.flatMap((n) => (CARDS[n] ? [[n, CARDS[n]] as const] : []))),
  search: async () => [CARDS['Monastery Swiftspear']],
  owned: new Map([['monastery swiftspear', 3]]),
  ...over,
});

const meta: DeckMeta = { name: 'Burn', format: 'modern', archetype: 'Aggro', description: '', gamePlan: 'Go face.', mulligan: '', sideboardGuides: [] };

describe('deck chat tools', () => {
  it('validates changes from model output', () => {
    expect(parseChanges([{ name: 'Lightning Bolt', board: 'main', delta: -1 }])).toEqual([{ name: 'Lightning Bolt', board: 'main', delta: -1 }]);
    expect(typeof parseChanges([])).toBe('string');
    expect(typeof parseChanges([{ name: 'X', board: 'graveyard', delta: 1 }])).toBe('string');
    expect(typeof parseChanges([{ name: 'X', board: 'main', delta: 0 }])).toBe('string');
    expect(typeof parseChanges([{ name: 'X', board: 'main', delta: 1.5 }])).toBe('string');
  });

  it('applies changes and refuses to remove cards that are not there', () => {
    const after = applyChanges(lists(), [{ name: 'Lightning Bolt', board: 'main', delta: -2 }, { name: 'Monastery Swiftspear', board: 'main', delta: 2 }]);
    expect(after).toMatchObject({ main: expect.arrayContaining([{ name: 'Lightning Bolt', quantity: 2 }, { name: 'Monastery Swiftspear', quantity: 2 }]) });
    expect(applyChanges(lists(), [{ name: 'Lightning Bolt', board: 'main', delta: -5 }])).toMatch(/can't remove 5/);
  });

  it('pairs removals and additions into swaps for the editor', () => {
    const actions = changeActions([
      { name: 'Lightning Bolt', board: 'main', delta: -2 },
      { name: 'Monastery Swiftspear', board: 'main', delta: 3 },
    ]);
    expect(actions.filter((a) => a.type === 'swap')).toHaveLength(2);
    expect(actions.filter((a) => a.type === 'adjust')).toEqual([{ type: 'adjust', name: 'Monastery Swiftspear', board: 'main', delta: 1 }]);
  });

  it('adds format legality to searches and reports ownership', async () => {
    const search = vi.fn(async () => [CARDS['Monastery Swiftspear']]);
    const out = await runTool(env({ search }), 'search_cards', { query: 't:creature c:r mv=1' });
    expect(search).toHaveBeenCalledWith('(t:creature c:r mv=1) f:modern');
    expect(out.content).toMatch(/Monastery Swiftspear · \{R\} · Creature — Human Monk · 1\/2 · Haste \/ Prowess/);
    expect(out.content).toMatch(/player owns 3/);
    await runTool(env({ search }), 'search_cards', { query: 'f:legacy t:goblin' });
    expect(search).toHaveBeenLastCalledWith('(f:legacy t:goblin)');
  });

  it('evaluates a change with before/after numbers and legality', async () => {
    const out = await runTool(env(), 'evaluate_changes', { changes: [{ name: 'Goblin Guide', board: 'main', delta: -1 }, { name: 'Banned Thing', board: 'main', delta: 1 }] });
    expect(out.isError).toBeFalsy();
    expect(out.content).toMatch(/Main deck size: 60/);
    expect(out.content).toMatch(/Average mana value: 1\.00 → 1\.02/);
    expect(out.content).toMatch(/Banned Thing is banned in Modern/);
  });

  it('reports unknown cards and impossible removals as tool errors', async () => {
    const unknown = await runTool(env(), 'evaluate_changes', { changes: [{ name: 'Not A Card', board: 'main', delta: 1 }] });
    expect(unknown).toMatchObject({ isError: true, content: expect.stringMatching(/doesn't know Not A Card/) });
    const tooMany = await runTool(env(), 'propose_changes', { title: 'x', reason: 'y', changes: [{ name: 'Lightning Bolt', board: 'main', delta: -9 }] });
    expect(tooMany.isError).toBe(true);
    expect((await runTool(env(), 'nope', {})).isError).toBe(true);
  });

  it('reads a proposal back from a tool call', () => {
    const p = readProposal({ id: 't1', name: 'propose_changes', input: { title: 'Faster', reason: 'Lower curve', changes: [{ name: 'Lightning Bolt', board: 'main', delta: -1 }] } });
    expect(p).toMatchObject({ id: 't1', title: 'Faster', changes: [{ name: 'Lightning Bolt', delta: -1 }] });
    expect(readProposal({ id: 't2', name: 'search_cards', input: {} })).toBeNull();
  });

  it('checks proposed notes', async () => {
    expect(parseNotes({ game_plan: '  Burn them out.  ' })).toEqual({ gamePlan: 'Burn them out.', mulligan: undefined, reason: '' });
    expect(typeof parseNotes({ game_plan: ' ', mulligan: '' })).toBe('string');
    expect(typeof parseNotes({ mulligan: 'x'.repeat(2000) })).toBe('string');
    expect((await runTool(env(), 'propose_notes', {})).isError).toBe(true);
    expect((await runTool(env(), 'propose_notes', { mulligan: 'Keep two-landers.' })).isError).toBeUndefined();
    expect(readProposal({ id: 'n', name: 'propose_notes', input: { mulligan: 'Keep two-landers.' } })).toMatchObject({ kind: 'notes', mulligan: 'Keep two-landers.' });
  });

  it('checks a sideboard plan against the deck', async () => {
    const l: Lists = { ...lists(), side: [{ name: 'Monastery Swiftspear', quantity: 3 }] };
    const ok = parseGuide({ opponent: ' Control ', in: [{ name: 'monastery swiftspear', quantity: 2 }], out: [{ name: 'Goblin Guide', quantity: 2 }], notes: 'Be fast.' }, l);
    expect(ok).toEqual({ opponent: 'Control', in: [{ name: 'Monastery Swiftspear', quantity: 2 }], out: [{ name: 'Goblin Guide', quantity: 2 }], notes: 'Be fast.' });
    // Too many copies, a card that isn't there, unbalanced.
    expect(parseGuide({ opponent: 'x', in: [{ name: 'Monastery Swiftspear', quantity: 4 }], out: [{ name: 'Goblin Guide', quantity: 4 }], notes: '' }, l)).toMatch(/only 3/);
    expect(parseGuide({ opponent: 'x', in: [{ name: 'Lightning Bolt', quantity: 1 }], out: [{ name: 'Goblin Guide', quantity: 1 }], notes: '' }, l)).toMatch(/isn't in the sideboard/);
    expect(parseGuide({ opponent: 'x', in: [{ name: 'Monastery Swiftspear', quantity: 1 }], out: [], notes: '' }, l)).toMatch(/must match/);
    expect((await runTool(env({ lists: () => l }), 'propose_sideboard_guide', { opponent: 'Control', in: [{ name: 'Monastery Swiftspear', quantity: 1 }], out: [{ name: 'Mountain', quantity: 1 }], notes: '' })).isError).toBeUndefined();
    expect(readProposal({ id: 'g', name: 'propose_sideboard_guide', input: { opponent: 'Control', in: [{ name: 'A', quantity: 1 }], out: [], notes: '' } })).toMatchObject({ kind: 'guide', opponent: 'Control' });
  });
});

describe('deck chat context', () => {
  const { main, side } = resolveAll(lists());

  it('snapshots the deck with card text, notes and stats', () => {
    const s = deckSnapshot(meta, main, side);
    expect(s.startsWith('<deck name="Burn" format="Modern">')).toBe(true);
    expect(s).toMatch(/- 4 Lightning Bolt · \{R\} · Instant · Lightning Bolt deals 3 damage to any target\./);
    expect(s).toMatch(/Game plan \(player's notes\): Go face\./);
    expect(s).toMatch(/Land count check/);
    expect(s).toMatch(/Flood risk/);
  });

  it('describes only what changed, with text for new cards', () => {
    expect(deckUpdate(meta, lists(), main, side)).toBeNull();
    const now = resolveAll({ main: [...lists().main.slice(0, 2), { name: 'Goblin Guide', quantity: 34 }, { name: 'Monastery Swiftspear', quantity: 2 }], side: [] });
    const u = deckUpdate(meta, lists(), now.main, now.side)!;
    expect(u).toMatch(/−2 Goblin Guide \(main deck\), \+2 Monastery Swiftspear \(main deck\)/);
    expect(u).toMatch(/New cards:\n- Monastery Swiftspear/);
  });

  it('tells the chat when the notes changed', () => {
    const before = notesText(meta);
    expect(deckUpdate(meta, lists(), main, side, before)).toBeNull();
    const u = deckUpdate({ ...meta, mulligan: 'Keep any two-lander.' }, lists(), main, side, before)!;
    expect(u).toMatch(/notes changed/);
    expect(u).toMatch(/Mulligan notes: Keep any two-lander\./);
    expect(u).not.toMatch(/Stats now/);
  });

  it('tells the chat the match record, and when it changes', () => {
    const match = { id: 'x', at: 1, opponent: 'Tron', won: 0, lost: 2, note: '' };
    const played = { ...meta, matches: [match, { ...match, id: 'y', won: 2, lost: 1 }, { ...match, id: 'z', opponent: 'Living End' }] };
    expect(notesText(played)).toContain('1–2 overall; 1–1 vs Tron, 0–1 vs Living End.');
    expect(deckUpdate(played, lists(), main, side, notesText(meta))).toContain('Match record');
  });

  it('tells the chat the record on the play and on the draw, only once a match says', () => {
    const match = { id: 'x', at: 1, opponent: 'Tron', won: 0, lost: 2, note: '' };
    expect(notesText({ ...meta, matches: [match] })).not.toMatch(/on the play/);
    const played = { ...meta, matches: [{ ...match, start: 'play' as const }, { ...match, id: 'y', won: 2, lost: 1, start: 'draw' as const }, { ...match, id: 'z' }] };
    expect(notesText(played)).toContain('By who started game one (2 matches say): 0–1 on the play, 1–0 on the draw.');
  });

  it('tells Claude how games go before and after sideboarding', () => {
    const match = { id: 'x', at: 1, opponent: 'Tron', won: 0, lost: 2, note: '' };
    const played = { ...meta, matches: [match, { ...match, id: 'y', won: 2, lost: 1, gameOne: 'lost' as const }, { ...match, id: 'z', won: 1, lost: 2 }] };
    expect(notesText(played)).toContain('Single games won–lost: 0–2 in game one, 2–1 after sideboarding (1 matches left out, not saying who won game one). vs Tron 0–2 in game one, 2–1 after sideboarding.');
  });

  it('builds a short handoff prompt without card text', () => {
    const p = handoffPrompt(meta, main, side);
    expect(p).toMatch(/^I'd like to talk through my Magic: The Gathering deck "Burn" \(Modern\)/);
    expect(p).toMatch(/\n4 Lightning Bolt\n/);
    expect(p).not.toMatch(/deals 3 damage/);
    expect(p.length).toBeLessThan(6000);
  });
});

describe('transcript', () => {
  it('shows typed text, hides app context and tool results, and keeps valid proposals only', () => {
    const items = transcript([
      { role: 'user', content: [{ type: 'text', text: '<deck name="Burn">…</deck>' }, { type: 'text', text: 'How is my curve?' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Let me check.' },
          { type: 'tool_use', id: 'a', name: 'search_cards', input: { query: 't:goblin' } },
          { type: 'tool_use', id: 'b', name: 'propose_changes', input: { title: 'Good', reason: 'r', changes: [{ name: 'Lightning Bolt', board: 'main', delta: 1 }] } },
          { type: 'tool_use', id: 'c', name: 'propose_changes', input: { title: 'Bad', reason: 'r', changes: [{ name: 'Nope', board: 'main', delta: 1 }] } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'a', content: '…' },
          { type: 'tool_result', tool_use_id: 'b', content: 'Shown' },
          { type: 'tool_result', tool_use_id: 'c', content: 'unknown', is_error: true },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
      { role: 'user', content: [{ type: 'text', text: '<deck_update>…</deck_update>' }, { type: 'text', text: 'Thanks' }] },
    ]);
    expect(items.map((i) => i.kind)).toEqual(['note', 'user', 'assistant', 'activity', 'proposal', 'assistant', 'note', 'user']);
    expect(items[1]).toEqual({ kind: 'user', text: 'How is my curve?' });
    expect(items[3]).toEqual({ kind: 'activity', text: 'Searched cards: t:goblin' });
    expect(items[4]).toMatchObject({ kind: 'proposal', proposal: { title: 'Good' } });
  });
});

describe('markdown', () => {
  it('parses paragraphs, lists and headings', () => {
    expect(parseBlocks('## Plan\nFirst line\nsecond line\n\n- one\n- two\n\n1. a\n2. b')).toEqual([
      { kind: 'h', text: 'Plan' },
      { kind: 'p', text: 'First line\nsecond line' },
      { kind: 'ul', items: ['one', 'two'] },
      { kind: 'ol', items: ['a', 'b'] },
    ]);
  });
});
