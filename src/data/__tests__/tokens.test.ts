import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { ensureCards } from '../repo';
import { ensureTokens } from '../tokens';

const raw = (id: string, name: string, more = {}) => ({ id, oracle_id: `o-${id}`, name, cmc: 0, type_line: 'Token Artifact', color_identity: [], legalities: {}, prices: {}, ...more });

function fakeScryfall(cards: ReturnType<typeof raw>[]) {
  const asked: { id?: string; name?: string }[][] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const { identifiers } = JSON.parse(init.body as string) as { identifiers: { id?: string; name?: string }[] };
    asked.push(identifiers);
    return new Response(JSON.stringify({ data: cards.filter((c) => identifiers.some((i) => i.id === c.id || i.name === c.name)), not_found: [] }));
  });
  return asked;
}

describe('tokens', () => {
  beforeEach(() => Promise.all([db.tokens.clear(), db.cards.clear()]));
  afterEach(() => vi.unstubAllGlobals());

  it('remembers which tokens and emblems a card makes, but not its other related cards', async () => {
    const part = (id: string, component: string, type_line: string) => ({ id, component, type_line, name: id });
    fakeScryfall([
      raw('fable', 'Fable', {
        all_parts: [part('fable', 'combo_piece', 'Enchantment'), part('treasure', 'token', 'Token Artifact'), part('emblem', 'combo_piece', 'Emblem — Chandra'), part('checklist', 'combo_piece', 'Card')],
      }),
      raw('bolt', 'Bolt'),
    ]);
    await ensureCards(['Fable', 'Bolt']);
    expect((await db.cards.get('fable'))!.tokenIds).toEqual(['treasure', 'emblem']);
    expect((await db.cards.get('bolt'))!.tokenIds).toBeUndefined();
  });

  it('asks only for tokens this device does not have', async () => {
    const asked = fakeScryfall([raw('a', 'Elemental'), raw('b', 'Elemental')]);
    await ensureTokens(['a']);
    await ensureTokens(['a', 'b']);
    await ensureTokens(['a', 'b']);
    expect(asked).toEqual([[{ id: 'a' }], [{ id: 'b' }]]);
    expect(await db.tokens.count()).toBe(2);
  });
});
