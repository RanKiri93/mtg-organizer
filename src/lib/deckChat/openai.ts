// The deck chat on OpenAI's models, two ways: with an OpenAI API key, called
// straight from the app (works on the phone), or on a ChatGPT plan through the
// local helper (scripts/chatgpt-bridge.mjs), which holds the sign-in and
// forwards requests to OpenAI's Responses API. The conversation is stored in the same shape as
// Claude's, so the transcript, proposals and Apply work unchanged, and it is
// converted to Responses input items on every request (the route keeps no
// server-side state: store is false and the whole history is resent).
import type Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT, type TurnCallbacks, type TurnResult, type TurnUsage } from './agent';
import { TOOL_DEFS, runTool, type ToolEnv } from './tools';

type Msg = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;

export const BRIDGE_URL = 'http://127.0.0.1:1455';
const HEADERS = { 'X-Planeswalk': '1' };
const OPENAI_API = 'https://api.openai.com/v1';

/** Where requests go: the ChatGPT-plan helper, or OpenAI's API with the player's key. */
export type Route = { kind: 'plan' } | { kind: 'key'; apiKey: string };

// --- OpenAI API key, saved in this browser only ---------------------------------

const OPENAI_KEY_STORAGE = 'openai-api-key';
const OPENAI_MODEL_STORAGE = 'openai-model';

export function loadOpenAISettings(): { apiKey: string; model: string } {
  try {
    return { apiKey: localStorage.getItem(OPENAI_KEY_STORAGE) ?? '', model: localStorage.getItem(OPENAI_MODEL_STORAGE) ?? '' };
  } catch {
    return { apiKey: '', model: '' };
  }
}

export function saveOpenAISettings(s: { apiKey: string; model: string }) {
  try {
    localStorage.setItem(OPENAI_KEY_STORAGE, s.apiKey.trim());
    localStorage.setItem(OPENAI_MODEL_STORAGE, s.model);
  } catch {
    /* storage blocked */
  }
}

/** Chat models from the account's model list, newest first; audio, image, embedding and other special models are left out. */
export function chatModels(ids: string[]): string[] {
  const skip = /audio|realtime|tts|transcribe|image|embedding|moderation|search|whisper|dall|davinci|babbage|instruct|codex|computer|deep-research|-mini-tts/;
  return ids.filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !skip.test(id)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

/** Checks the key by listing its models. */
export async function listKeyModels(apiKey: string): Promise<string[]> {
  const r = await fetch(`${OPENAI_API}/models`, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!r.ok) throw await readError(r);
  const body = await r.json();
  return chatModels((body.data ?? []).map((m: { id: string }) => m.id));
}
const MAX_STEPS = 10;
const TOOL_NAMES = new Set(TOOL_DEFS.map((t) => t.name));
const TOOLS_MODE_STORAGE = 'chatgpt-tools-mode';

export class ChatGPTError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

// --- The helper --------------------------------------------------------------

export interface BridgeStatus {
  /** The helper is running but refuses this page's address. */
  refused?: boolean;
  signedIn: boolean;
  email: string | null;
  planUsage: boolean;
}

/** The helper's state, or null when it isn't running. */
export async function bridgeStatus(signal?: AbortSignal): Promise<BridgeStatus | null> {
  try {
    const r = await fetch(`${BRIDGE_URL}/status`, { headers: HEADERS, signal });
    if (r.status === 403) return { refused: true, signedIn: false, email: null, planUsage: false };
    if (!r.ok) return null;
    const s = await r.json();
    return { signedIn: !!s.signedIn, email: s.email ?? null, planUsage: !!s.planUsage };
  } catch {
    return null;
  }
}

/** Starts a sign-in; the helper opens the browser, and the link is returned in case it can't. */
export async function startSignIn(): Promise<string> {
  const r = await fetch(`${BRIDGE_URL}/signin`, { method: 'POST', headers: HEADERS });
  if (!r.ok) throw new ChatGPTError("The ChatGPT helper couldn't start a sign-in.");
  return (await r.json()).url;
}

export async function signOut(): Promise<void> {
  await fetch(`${BRIDGE_URL}/signout`, { method: 'POST', headers: HEADERS });
}

export interface ChatGPTModel {
  slug: string;
  name: string;
}

export async function listModels(): Promise<ChatGPTModel[]> {
  const r = await fetch(`${BRIDGE_URL}/models`, { headers: HEADERS });
  if (!r.ok) throw await readError(r);
  return (await r.json()).models ?? [];
}

// --- Errors ------------------------------------------------------------------

const MESSAGES: Record<string, string> = {
  subscription_sharing_usage_limit_exceeded: "You've reached your ChatGPT plan's usage limit. It resets on its own; see ChatGPT Settings → Usage.",
  subscription_sharing_user_not_eligible: "This ChatGPT account can't use its plan in other apps.",
  subscription_sharing_usage_unavailable: 'ChatGPT plan usage is unavailable right now. Try again in a little while.',
  subscription_sharing_user_unavailable: 'ChatGPT plan usage is unavailable right now. Try again in a little while.',
  subscription_sharing_invalid_user: 'ChatGPT no longer accepts this sign-in. Sign out and sign in again.',
  subscription_sharing_route_not_supported: 'OpenAI rejected the request route. The helper may need an update.',
  bridge_not_signed_in: 'Not signed in to ChatGPT. Press "Sign in" first.',
  invalid_api_key: 'OpenAI rejected the API key. Check it in the settings.',
  insufficient_quota: 'Your OpenAI account is out of credit or over its spending limit.',
  rate_limit_exceeded: 'Rate limited by OpenAI. Wait a moment and try again.',
  model_not_found: "This OpenAI key can't use that model. Pick another in the settings.",
  bridge_origin: "This page isn't allowed to use the ChatGPT helper. See CHATGPT_BRIDGE_ORIGINS in scripts/chatgpt-bridge.mjs.",
};

async function readError(r: Response): Promise<ChatGPTError> {
  let body: { error?: { code?: string; message?: string; param?: string }; detail?: string } = {};
  try {
    body = await r.json();
  } catch {
    /* not JSON */
  }
  const code = body.error?.code;
  const known = code ? MESSAGES[code] : undefined;
  const detail = body.error?.message ?? body.detail ?? `HTTP ${r.status}`;
  return new ChatGPTError(known ?? `ChatGPT rejected the request: ${detail}`, code, r.status);
}

export function chatgptErrorMessage(e: unknown, route: Route['kind'] = 'plan'): string {
  if ((e as Error)?.name === 'AbortError') return 'Stopped.';
  if (e instanceof ChatGPTError) return e.message;
  if (e instanceof TypeError) return route === 'key' ? "Couldn't reach OpenAI. Check your connection." : "Couldn't reach the ChatGPT helper. Is `npm run chatgpt` running on this computer?";
  return (e as Error)?.message ?? 'Something went wrong.';
}

// --- Conversation → Responses input --------------------------------------------

type InputItem =
  | { role: 'user' | 'assistant'; content: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

const resultText = (c: Anthropic.Beta.BetaToolResultBlockParam['content']): string =>
  typeof c === 'string' ? c : (c ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('\n');

/** The stored history as Responses input. Claude-only blocks (thinking, web search) are left out. */
export function toInput(messages: Msg[]): InputItem[] {
  const out: InputItem[] = [];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const blocks: Block[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    let text = '';
    const flush = () => {
      if (text) out.push({ role: m.role as 'user' | 'assistant', content: text });
      text = '';
    };
    for (const b of blocks) {
      if (b.type === 'text') text += (text ? '\n\n' : '') + b.text;
      else if (b.type === 'tool_use') {
        flush();
        out.push({ type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
      } else if (b.type === 'tool_result') {
        flush();
        out.push({ type: 'function_call_output', call_id: b.tool_use_id, output: resultText(b.content) });
      }
    }
    flush();
  }
  return out;
}

// --- Tools ---------------------------------------------------------------------

/** 'namespace' is what the plan route asks for; 'plain' is the fallback if it turns out to reject that. */
type ToolsMode = 'namespace' | 'plain';

function functions() {
  return TOOL_DEFS.map((t) => ({ type: 'function' as const, name: t.name, description: t.description, parameters: t.input_schema }));
}

export function toolsFor(mode: ToolsMode) {
  return mode === 'plain' ? functions() : [{ type: 'namespace', name: 'deck', description: "Tools for reading cards and testing changes to the player's deck.", tools: functions() }];
}

/** A function call's name without a namespace prefix ("deck.search_cards" → "search_cards"). */
export function bareName(name: string): string {
  if (TOOL_NAMES.has(name)) return name;
  const tail = name.split(/[.:/]|__/).at(-1) ?? name;
  return TOOL_NAMES.has(tail) ? tail : name;
}

function loadMode(): ToolsMode {
  try {
    return localStorage.getItem(TOOLS_MODE_STORAGE) === 'plain' ? 'plain' : 'namespace';
  } catch {
    return 'namespace';
  }
}
function saveMode(m: ToolsMode) {
  try {
    localStorage.setItem(TOOLS_MODE_STORAGE, m);
  } catch {
    /* storage blocked */
  }
}

// --- Streaming -------------------------------------------------------------------

interface OutputItem {
  type: string;
  role?: string;
  content?: { type: string; text?: string }[];
  call_id?: string;
  name?: string;
  arguments?: string;
}
interface FinalResponse {
  status?: string;
  output?: OutputItem[];
  incomplete_details?: { reason?: string } | null;
  error?: { code?: string; message?: string } | null;
}

/** Reads a Responses event stream to the end; returns the final response. */
export async function readStream(body: ReadableStream<Uint8Array>, onDelta: (d: string) => void): Promise<FinalResponse> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let final: FinalResponse | null = null;
  const handle = (raw: string) => {
    const data = raw
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') return;
    let ev: { type?: string; delta?: string; response?: FinalResponse; error?: { code?: string; message?: string }; code?: string; message?: string };
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') onDelta(ev.delta);
    else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') final = ev.response ?? {};
    else if (ev.type === 'response.failed') {
      const err = ev.response?.error;
      throw new ChatGPTError((err?.code && MESSAGES[err.code]) ?? `ChatGPT couldn't answer: ${err?.message ?? 'unknown error'}`, err?.code);
    } else if (ev.type === 'error') {
      const code = ev.error?.code ?? ev.code;
      throw new ChatGPTError((code && MESSAGES[code]) ?? `ChatGPT error: ${ev.error?.message ?? ev.message ?? 'unknown'}`, code);
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      handle(buf.slice(0, i));
      buf = buf.slice(i + 2);
    }
  }
  if (buf.trim()) handle(buf);
  // Only a completed (or explicitly incomplete) response counts; a stream that just stops is a failure.
  if (!final) throw new ChatGPTError('The connection to ChatGPT dropped before the answer finished. Try again.');
  return final;
}

/** The final response as a stored assistant message, plus its function calls. */
export function fromOutput(output: OutputItem[]): { content: Anthropic.Beta.BetaContentBlockParam[]; calls: { id: string; name: string; input: unknown; bad?: boolean }[] } {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  const calls: { id: string; name: string; input: unknown; bad?: boolean }[] = [];
  for (const item of output) {
    if (item.type === 'message' && item.role === 'assistant') {
      const text = (item.content ?? []).map((c) => (c.type === 'output_text' ? (c.text ?? '') : '')).join('');
      if (text) content.push({ type: 'text', text });
    } else if (item.type === 'function_call' && item.call_id && item.name) {
      let input: unknown = {};
      let bad = false;
      try {
        input = JSON.parse(item.arguments || '{}');
      } catch {
        bad = true;
      }
      const call = { id: item.call_id, name: bareName(item.name), input, bad };
      calls.push(call);
      content.push({ type: 'tool_use', id: call.id, name: call.name, input: (bad ? {} : input) as Record<string, unknown> });
    }
  }
  return { content, calls };
}

// --- One turn ------------------------------------------------------------------------

/** Like Claude's runTurn, on OpenAI. Cost isn't tracked here: plan usage has no per-request price, and API-key spending shows in the OpenAI dashboard. */
export async function runTurnChatGPT(opts: {
  route: Route;
  model: string;
  history: Msg[];
  userContent: Anthropic.Beta.BetaContentBlockParam[];
  env: ToolEnv;
  callbacks: TurnCallbacks;
  signal?: AbortSignal;
  /** Most requests in this turn; longer jobs such as drafting a whole deck ask for more. */
  maxSteps?: number;
}): Promise<TurnResult> {
  const { env, callbacks } = opts;
  const messages: Msg[] = [...opts.history, { role: 'user', content: opts.userContent }];
  const usage: TurnUsage = { cost: 0, requests: 0 };
  callbacks.onMessages(messages);
  const { route } = opts;
  // The regular API takes plain function tools; the plan route asks for a namespace.
  let mode: ToolsMode = route.kind === 'key' ? 'plain' : loadMode();
  const url = route.kind === 'key' ? `${OPENAI_API}/responses` : `${BRIDGE_URL}/responses`;
  const headers: Record<string, string> = route.kind === 'key' ? { Authorization: `Bearer ${route.apiKey}` } : { ...HEADERS };

  for (let step = 0; step < (opts.maxSteps ?? MAX_STEPS); step++) {
    callbacks.onPartial('');
    let partial = '';
    const request = () =>
      fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: opts.model, instructions: SYSTEM_PROMPT, input: toInput(messages), tools: toolsFor(mode), store: false, stream: true }),
        signal: opts.signal,
      });
    let r = await request();
    if (!r.ok) {
      const err = await readError(r);
      // If the route won't take namespaced tools, try plain functions once and remember.
      if (route.kind === 'plan' && mode === 'namespace' && r.status === 400 && /namespace|tools/i.test(`${err.code} ${err.message}`)) {
        mode = 'plain';
        r = await request();
        if (!r.ok) throw await readError(r);
        saveMode(mode);
      } else throw err;
    }
    const final = await readStream(r.body!, (d) => {
      partial += d;
      callbacks.onPartial(partial);
    });
    callbacks.onPartial('');
    usage.requests++;
    callbacks.onUsage?.({ ...usage });

    const { content, calls } = fromOutput(final.output ?? []);
    const cutOff = final.status === 'incomplete';
    if (cutOff && calls.length) {
      return { messages, usage, problem: `ChatGPT stopped in the middle of a step (${final.incomplete_details?.reason ?? 'incomplete'}). Try a narrower question.` };
    }
    if (!content.length) return { messages, usage, problem: 'ChatGPT sent back an empty answer. Try again.' };
    messages.push({ role: 'assistant', content });
    callbacks.onMessages(messages);
    if (!calls.length) return { messages, usage, ...(cutOff ? { problem: 'ChatGPT stopped before finishing this answer.' } : {}) };

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      callbacks.onTool(call.name);
      let out;
      if (call.bad) out = { content: 'The arguments were not valid JSON. Call the tool again with valid arguments.', isError: true };
      else
        try {
          out = await runTool(env, call.name, call.input);
        } catch (e) {
          out = { content: `The tool failed: ${(e as Error)?.message ?? 'unknown error'}`, isError: true };
        }
      results.push({ type: 'tool_result', tool_use_id: call.id, content: out.content, ...(out.isError ? { is_error: true } : {}) });
    }
    callbacks.onTool(null);
    messages.push({ role: 'user', content: results });
    callbacks.onMessages(messages);
    if (opts.signal?.aborted) return { messages, usage, problem: 'Stopped.' };
  }
  return { messages, usage, problem: 'ChatGPT took too many steps on this one; ask it to continue if you want more.' };
}
