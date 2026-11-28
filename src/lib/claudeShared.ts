// What every Claude feature in the app shares: the models on offer, their
// prices, the user's API key and settings (kept in this browser only), and
// plain-language error messages.
import Anthropic from '@anthropic-ai/sdk';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'strongest play', price: { input: 4, output: 20, cacheRead: 0.2 }, fallbacks: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'good balance', price: { input: 2, output: 10, cacheRead: 0.1 }, fallbacks: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'fast and cheap', price: { input: 0.1, output: 0.5, cacheRead: 0.01 }, fallbacks: false },
] as const;
export type ModelId = (typeof MODELS)[number]['id'];
export type Effort = 'low' | 'medium' | 'high';

export interface ClaudeSettings {
  apiKey: string;
  model: ModelId;
  effort: Effort;
}

export interface Usage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  cost: number;
}

/** Web search is billed per search on top of tokens: $10 per 1,000. */
export const WEB_SEARCH_PRICE = 0.01;

export function costOf(model: ModelId, u: Omit<Usage, 'cost'>): number {
  const p = MODELS.find((m) => m.id === model)!.price;
  return (u.input * p.input + u.cacheWrite * p.input * 1.25 + u.cacheRead * p.cacheRead + u.output * p.output) / 1e6;
}

export function errorMessage(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was rejected. Check it in the settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return "This API key can't use that model.";
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the API. Wait a moment and try again.';
  if (e instanceof Anthropic.BadRequestError) return `The request was rejected: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API. Check your connection.";
  if (e instanceof Anthropic.APIUserAbortError) return 'Stopped.';
  if (e instanceof Anthropic.APIError) return `API error ${e.status}: ${e.message}`;
  return (e as Error)?.message ?? 'Something went wrong.';
}

// --- Settings, saved in this browser only ------------------------------------

const KEY_STORAGE = 'claude-api-key';
/** The name predates the deck chat; Versus and the chat share it. */
const SETTINGS_STORAGE = 'claude-opponent-settings';

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage blocked: the setting just won't persist */
  }
};

export function loadSettings(): ClaudeSettings {
  let saved: Partial<ClaudeSettings> = {};
  try {
    saved = JSON.parse(read(SETTINGS_STORAGE) ?? '{}');
  } catch {
    /* ignore a corrupt value */
  }
  const model = MODELS.some((m) => m.id === saved.model) ? saved.model! : 'claude-opus-5-5';
  return { apiKey: read(KEY_STORAGE) ?? '', model, effort: saved.effort ?? 'medium' };
}

export function saveSettings(s: ClaudeSettings) {
  write(KEY_STORAGE, s.apiKey.trim());
  write(SETTINGS_STORAGE, JSON.stringify({ model: s.model, effort: s.effort }));
}
