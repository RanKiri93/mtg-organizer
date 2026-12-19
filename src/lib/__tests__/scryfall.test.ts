import { afterEach, expect, it, vi } from 'vitest';
import { autocomplete, closestNames, fetchCardsByName, nameDistance } from '../scryfall';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('spaces batch lookups half a second apart without holding up searches', async () => {
  vi.useFakeTimers();
  const sent: [string, number][] = [];
  const start = Date.now();
  vi.stubGlobal('fetch', async (url: string) => {
    sent.push([url.includes('autocomplete') ? 'search' : 'batch', Date.now() - start]);
    return new Response(JSON.stringify({ data: [], not_found: [] }));
  });
  // Two callers at the same moment, three batches between them.
  const all = Promise.all([fetchCardsByName(Array.from({ length: 100 }, (_, i) => `Card ${i}`)), fetchCardsByName(['Opt']), autocomplete('opt')]);
  await vi.runAllTimersAsync();
  await all;
  const batches = sent.filter(([kind]) => kind === 'batch').map(([, at]) => at);
  expect(batches).toEqual([0, 500, 1000]);
  expect(sent.find(([kind]) => kind === 'search')![1]).toBe(100);
});

/** A pretend Scryfall: fuzzy matches by exact typo, autocomplete by prefix over a few names. */
function fakeScryfall(fuzzy: Record<string, string>, names: string[]) {
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url).searchParams;
    if (url.includes('/cards/named')) {
      const hit = fuzzy[params.get('fuzzy')!];
      return hit ? new Response(JSON.stringify({ name: hit })) : new Response(JSON.stringify({ object: 'error' }), { status: 404 });
    }
    const q = params.get('q')!.toLowerCase();
    return new Response(JSON.stringify({ data: names.filter((n) => n.toLowerCase().startsWith(q)) }));
  });
}

it('counts a swapped pair of letters as one slip', () => {
  expect(nameDistance('Lightning Blot', 'lightning bolt')).toBe(1);
  expect(nameDistance('Counterspel', 'Counterspell')).toBe(1);
  expect(nameDistance('Opt', 'Ponder')).toBe(5);
});

it('suggests the real cards a misspelled name may mean, closest first', async () => {
  fakeScryfall({ 'Lightning Blot': 'Lightning Blow' }, ['Lightning Blow', 'Lightning Bolt', 'Lightning Blast', 'Lightning Berserker', 'Delver of Secrets // Insectile Aberration', 'Fire // Ice', 'Counterspell', 'Brainstone', 'Brainstorm']);
  // Scryfall's own pick stays first on a tie; far-off names are left out.
  expect(await closestNames('Lightning Blot')).toEqual(['Lightning Blow', 'Lightning Bolt', 'Lightning Blast']);
  // Double-faced cards are suggested by their front, as decklists write them.
  expect(await closestNames('Delver of Secret')).toEqual(['Delver of Secrets']);
  // Two-part names stay in full when written in full.
  expect(await closestNames('Fire // Icee')).toEqual(['Fire // Ice']);
  expect(await closestNames('Counterspel')).toEqual(['Counterspell']);
  expect(await closestNames('Brainstrom')).toEqual(['Brainstorm', 'Brainstone']);
  expect(await closestNames('Xyzzy Plugh')).toEqual([]);
});

it('reports a failed suggestion lookup instead of saying there is no match', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  await expect(closestNames('Opt')).rejects.toThrow('503');
});
