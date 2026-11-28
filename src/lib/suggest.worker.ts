// Runs the mana base searches off the main thread; they simulate thousands of games.
import { suggest, type SuggestInput } from './manaSuggest';
import { buildManaBase, type BuildInput } from './manaBuild';

export type WorkerRequest = { kind: 'fix'; input: SuggestInput } | { kind: 'build'; input: BuildInput };

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  let last = 0;
  const progress = (done: number) => {
    const now = performance.now();
    if (now - last > 100) {
      last = now;
      self.postMessage({ type: 'progress', done });
    }
  };
  const result = e.data.kind === 'fix' ? suggest(e.data.input, progress) : buildManaBase(e.data.input, progress);
  self.postMessage({ type: 'done', result });
};
