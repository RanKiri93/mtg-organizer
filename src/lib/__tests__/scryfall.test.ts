import { afterEach, expect, it, vi } from 'vitest';
import { autocomplete, fetchCardsByName } from '../scryfall';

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
