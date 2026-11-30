import { describe, expect, it, vi } from 'vitest';
import type { Card } from '../scryfall';
import type { ResolvedEntry } from '../stats';
import type { DeckBrief } from '../../data/db';
import { parseDirections, readProposal, runTool, type ToolEnv } from '../deckChat/tools';
import { briefText, buildStatus, deckSnapshot, deckUpdate, notesText, type DeckMeta } from '../deckChat/context';

const card = (over: Partial<Card>): Card => ({
  key: (over.name ?? '').toLowerCase(), id: '', oracleId: '', name: '', manaCost: '', cmc: 0, typeLine: '', oracleText: '',
  colors: [], colorIdentity: [], legalities: { pioneer: 'legal' }, fetchedAt: 0, ...over,
});

const CARDS: Record<string, Card> = {
  Mountain: card({ name: 'Mountain', typeLine: 'Basic Land — Mountain', priceUsd: 0.2 }),
  'Play with Fire': card({ name: 'Play with Fire', cmc: 1, manaCost: '{R}', typeLine: 'Instant', oracleText: 'Play with Fire deals 2 damage to any target.', priceUsd: 0.25 }),
  'Monastery Swiftspear': card({ name: 'Monastery Swiftspear', cmc: 1, manaCost: '{R}', typeLine: 'Creature — Human Monk', oracleText: 'Haste\nProwess', priceUsd: 1 }),
};

const brief: DeckBrief = { concept: 'Cheap red spells\nwith prowess.', colors: ['R'], budgetTotal: 80, budgetPerCard: 5, ownedFree: true, targets: { lands: 22 } };
const meta: DeckMeta = { name: 'Prowess', format: 'pioneer', archetype: '', description: '', gamePlan: '', mulligan: '', sideboardGuides: [], status: 'building', brief };

const env = (over: Partial<ToolEnv> = {}): ToolEnv => ({
  format: 'pioneer',
  lists: () => ({ main: [{ name: 'Play with Fire', quantity: 4 }], side: [] }),
  resolve: async (names) => new Map(names.flatMap((n) => (CARDS[n] ? [[n, CARDS[n]] as const] : []))),
  search: async () => [CARDS['Monastery Swiftspear']],
  owned: new Map([['monastery swiftspear', 2]]),
  brief,
  ...over,
});

const resolved = (es: { name: string; quantity: number }[]): ResolvedEntry[] => es.map((e) => ({ ...e, card: CARDS[e.name] }));

describe('building from scratch: context', () => {
  it('puts the brief in the notes while building, and a short line once finished', () => {
    const text = briefText(meta);
    expect(text).toMatch(/^<brief>/);
    expect(text).toMatch(/Concept: Cheap red spells \/ with prowess\./);
    expect(text).toMatch(/Colours: red/);
    expect(text).toMatch(/whole deck at most \$80\.00, any one card at most \$5\.00/);
    expect(text).toMatch(/Lands 22/);
    expect(notesText(meta)).toContain('<brief>');
    expect(briefText({ ...meta, status: undefined })).toMatch(/marked it as finished/);
    expect(briefText({ ...meta, brief: undefined })).toBe('');
  });

  it('reports cost and slots, and handles an empty deck', () => {
    const main = resolved([{ name: 'Play with Fire', quantity: 4 }, { name: 'Monastery Swiftspear', quantity: 4 }, { name: 'Mountain', quantity: 10 }]);
    const status = buildStatus(meta, main, [], new Map([['monastery swiftspear', 2]]));
    // 4 × $0.25 + 2 unowned × $1; basics free.
    expect(status).toMatch(/Cost of cards to buy so far: \$3\.00 of \$80\.00/);
    expect(status).toMatch(/Threats 4\/14, Interaction 4\/10, .*Lands 10\/22/);
    const snap = deckSnapshot(meta, [], []);
    expect(snap).toMatch(/Main deck: empty so far\./);
    expect(snap).not.toMatch(/Stats:/);
    expect(snap).toMatch(/Slots .*Threats 0\/14/);
  });

  it('includes the build status in updates', () => {
    const now = resolved([{ name: 'Play with Fire', quantity: 4 }]);
    const out = deckUpdate(meta, { main: [], side: [] }, now, [], notesText(meta));
    expect(out).toMatch(/Interaction 4\/10/);
  });
});

describe('building from scratch: tools', () => {
  it('adds the per-card limit to searches unless the query sets a price', async () => {
    const search = vi.fn(async () => [CARDS['Monastery Swiftspear']]);
    await runTool(env({ search }), 'search_cards', { query: 't:creature c:r' });
    expect(search).toHaveBeenLastCalledWith('(t:creature c:r) f:pioneer usd<=5');
    await runTool(env({ search }), 'search_cards', { query: 't:creature usd<1' });
    expect(search).toHaveBeenLastCalledWith('(t:creature usd<1) f:pioneer');
    await runTool(env({ search, brief: undefined }), 'search_cards', { query: 't:creature' });
    expect(search).toHaveBeenLastCalledWith('(t:creature) f:pioneer');
  });

  it('reports cost and slot changes when evaluating', async () => {
    const out = await runTool(env(), 'evaluate_changes', { changes: [{ name: 'Monastery Swiftspear', board: 'main', delta: 4 }] });
    expect(out.isError).toBeFalsy();
    // Two Swiftspears are owned, so only two are bought.
    expect(out.content).toMatch(/Cost of cards to buy: \$1\.00 → \$3\.00 \(budget \$80\.00\)/);
    expect(out.content).toMatch(/Threats 0 → 4\/14/);
  });

  const direction = (over: Record<string, unknown> = {}) => ({
    title: 'Prowess burn',
    summary: 'Fast and cheap.',
    key_cards: ['Monastery Swiftspear', 'Play with Fire'],
    estimated_cost: 65,
    colors: ['R', 'X', 'R'],
    targets: { threats: 14, interaction: 12, cardFlow: 6, other: 6, lands: 22 },
    ...over,
  });

  it('checks directions and reads them back as a proposal', async () => {
    const ds = parseDirections([direction(), direction({ title: 'Other' })]);
    expect(ds).toMatchObject([{ title: 'Prowess burn', keyCards: ['Monastery Swiftspear', 'Play with Fire'], cost: 65, colors: ['R'], targets: { lands: 22 } }, { title: 'Other' }]);
    expect(typeof parseDirections([direction()])).toBe('string');
    expect(typeof parseDirections([direction(), direction({ targets: { threats: -1 } })])).toBe('string');
    expect((await runTool(env(), 'propose_directions', { directions: [direction(), direction()] })).isError).toBeFalsy();
    expect((await runTool(env({ brief: undefined }), 'propose_directions', { directions: [direction(), direction()] })).isError).toBe(true);
    expect(readProposal({ id: 't1', name: 'propose_directions', input: { directions: [direction(), direction()] } })).toMatchObject({ kind: 'directions', id: 't1' });
  });
});
