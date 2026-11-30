// Talk the deck through with Claude (API key) or ChatGPT (your plan, through
// the local helper): it sees the list, your notes and the app's numbers, can
// search cards and test changes, and offers proposals you apply to your
// unsaved edits. Otherwise the deck can be handed to claude.ai or ChatGPT.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type Anthropic from '@anthropic-ai/sdk';
import { Capacitor } from '@capacitor/core';
import type { Deck, SideboardGuide } from '../../data/db';
import { clearDeckChat, resolveCards, saveDeckChat, updateDeck, useDeckChat } from '../../data/repo';
import { MODELS, errorMessage, loadSettings, saveSettings, type ClaudeSettings, type Effort, type ModelId } from '../../lib/claudeShared';
import { deckSnapshot, deckUpdate, handoffPrompt, notesText, type DeckMeta } from '../../lib/deckChat/context';
import { runTurn, settle } from '../../lib/deckChat/agent';
import { bridgeStatus, chatgptErrorMessage, listKeyModels, listModels, loadOpenAISettings, runTurnChatGPT, saveOpenAISettings, signOut, startSignIn, type BridgeStatus, type ChatGPTModel } from '../../lib/deckChat/openai';
import { applyChanges, changeActions, parseGuide, type Proposal, type ToolEnv } from '../../lib/deckChat/tools';
import { SLOTS, SLOT_NAMES } from '../../lib/buildPlan';
import { transcript } from '../../lib/deckChat/transcript';
import { formatChange, withoutEmpty } from '../../lib/deckDiff';
import type { Lists } from '../../lib/draft';
import { searchCards } from '../../lib/scryfall';
import type { ResolvedEntry } from '../../lib/stats';
import { CardName, Markdown } from '../Markdown';
import { Button, fieldClass } from '../ui';
import { useEditor } from './editor';

type Msg = Anthropic.Beta.BetaMessageParam;

const WEB_STORAGE = 'deck-chat-web-search';
const PROVIDER_STORAGE = 'deck-chat-provider';
const CHATGPT_MODEL_STORAGE = 'chatgpt-model';
/** Claude with an API key, OpenAI with an API key, or a ChatGPT plan through the desktop helper. */
type Provider = 'claude' | 'openai' | 'chatgpt';
const PROVIDERS: Provider[] = ['claude', 'openai', 'chatgpt'];

const readLocal = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writeLocal = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage blocked */
  }
};
const STARTERS = ["What are this deck's weak spots?", 'Write my game plan and mulligan notes', 'Is my mana base right?', 'Help me lower the curve', 'Budget upgrades under $5 a card'];

/** Quick requests for a deck being built from scratch. Drafting the whole deck takes many steps, so it gets more. */
const BUILD_ACTIONS: { label: string; text: string; maxSteps?: number }[] = [
  { label: 'Suggest directions', text: 'Suggest two or three directions for this deck.' },
  { label: 'Fill the next slot', text: 'Fill the next slot that is short of its target.' },
  { label: 'Draft the rest', text: "Draft the rest of the deck for me: one proposal per slot that's short of its target, lands last.", maxSteps: 40 },
  { label: 'Get under budget', text: 'How do I get this deck under budget?' },
];
const TOOL_LABELS: Record<string, string> = {
  search_cards: 'Searching cards…',
  get_cards: 'Reading card text…',
  evaluate_changes: 'Testing a change…',
  propose_changes: 'Writing up a proposal…',
  propose_notes: 'Writing your notes…',
  propose_sideboard_guide: 'Writing a sideboard plan…',
  propose_directions: 'Writing up directions…',
};

/** Longest prompt we put in a link; past this it's copied for pasting instead. */
const MAX_LINK_CHARS = 6000;
const HANDOFFS = [
  { id: 'claude', label: 'Open in Claude', url: 'https://claude.ai/new', param: 'q' },
  { id: 'chatgpt', label: 'Open in ChatGPT', url: 'https://chatgpt.com/', param: 'q' },
] as const;

const chip = (on: boolean) => `min-h-9 cursor-pointer rounded-full border px-3.5 text-[13px] ${on ? 'border-bone bg-bone font-semibold text-ink' : 'border-line bg-transparent text-soft hover:bg-raised'}`;
const clean = (l: Lists): Lists => ({ main: withoutEmpty(l.main), side: withoutEmpty(l.side) });

function Settings({ value, onSave, onCancel }: { value: ClaudeSettings; onSave: (s: ClaudeSettings) => void; onCancel?: () => void }) {
  const [s, setS] = useState(value);
  return (
    <div className="flex flex-col gap-4 rounded-xl bg-ink p-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">Anthropic API key</span>
        <input type="password" autoComplete="off" className={fieldClass} placeholder="sk-ant-…" value={s.apiKey} onChange={(e) => setS({ ...s, apiKey: e.target.value })} />
        <span className="mt-1.5 block text-[12px] text-muted">Saved only in this browser and sent only to Anthropic. Shared with the Versus mode. Use a key with a spending limit.</span>
      </label>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1.5 text-[13px] text-muted">Model</legend>
        <div className="flex flex-wrap gap-1.5">
          {MODELS.map((m) => (
            <button key={m.id} type="button" aria-pressed={s.model === m.id} className={chip(s.model === m.id)} onClick={() => setS({ ...s, model: m.id as ModelId })}>
              {m.label.replace('Claude ', '')}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1.5 text-[13px] text-muted">How hard Claude thinks</legend>
        <div className="flex flex-wrap gap-1.5">
          {(['low', 'medium', 'high'] as Effort[]).map((e) => (
            <button key={e} type="button" aria-pressed={s.effort === e} className={chip(s.effort === e)} onClick={() => setS({ ...s, effort: e })}>
              {e[0].toUpperCase() + e.slice(1)}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onSave({ ...s, apiKey: s.apiKey.trim() })} disabled={!s.apiKey.trim()}>
          Save
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

const PROVIDER_LABELS: Record<Provider, string> = { claude: 'Claude (API key)', openai: 'ChatGPT (API key)', chatgpt: 'ChatGPT (your plan)' };

function ProviderPicker({ value, onChange }: { value: Provider; onChange: (p: Provider) => void }) {
  // The plan route needs the desktop helper, so the phone doesn't offer it.
  const offered = PROVIDERS.filter((p) => p !== 'chatgpt' || !Capacitor.isNativePlatform());
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chat with">
      <span className="mr-1 text-[13px] text-muted">Chat with</span>
      {offered.map((p) => (
        <button key={p} type="button" aria-pressed={value === p} className={chip(value === p)} onClick={() => onChange(p)}>
          {PROVIDER_LABELS[p]}
        </button>
      ))}
    </div>
  );
}

/** OpenAI API key and model. Saving checks the key by loading its model list. */
function OpenAISettings({ value, onSave, onCancel }: { value: { apiKey: string; model: string }; onSave: (s: { apiKey: string; model: string }) => void; onCancel?: () => void }) {
  const [key, setKey] = useState(value.apiKey);
  const [model, setModel] = useState(value.model);
  const [models, setModels] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();

  const load = async (k: string) => {
    setChecking(true);
    setError(undefined);
    try {
      const m = await listKeyModels(k);
      setModels(m);
      if (!m.length) setError('This key has no chat models available.');
      return m;
    } catch (e) {
      setError(chatgptErrorMessage(e, 'key'));
      return null;
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    if (value.apiKey) void load(value.apiKey);
  }, [value.apiKey]);

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-ink p-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-muted">OpenAI API key</span>
        <input type="password" autoComplete="off" className={fieldClass} placeholder="sk-…" value={key} onChange={(e) => setKey(e.target.value)} />
        <span className="mt-1.5 block text-[12px] text-muted">Saved only on this device and sent only to OpenAI. Billed to your OpenAI API account, which is separate from a ChatGPT subscription. Use a key with a spending limit.</span>
      </label>
      {models.length > 0 && (
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-muted">Model</span>
          <select className={fieldClass} value={models.includes(model) ? model : models[0]} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p className="m-0 text-[13px] text-minus">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!key.trim() || checking}
          onClick={async () => {
            const k = key.trim();
            // A new key: load its models first, then save with a model that exists.
            const list = models.length && k === value.apiKey ? models : await load(k);
            if (!list?.length) return;
            onSave({ apiKey: k, model: list.includes(model) ? model : list[0] });
          }}
        >
          {checking ? 'Checking…' : 'Save'}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

/** Connects to the local helper, signs in, and picks a model. Polls while something is missing. */
function ChatGPTSetup({ model, onModel, onReady }: { model: string; onModel: (slug: string) => void; onReady: (ready: boolean) => void }) {
  const native = Capacitor.isNativePlatform();
  const [status, setStatus] = useState<BridgeStatus | null | undefined>();
  const [models, setModels] = useState<ChatGPTModel[]>([]);
  const [link, setLink] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (native) return;
    let stop = false;
    const tick = async () => {
      const s = await bridgeStatus();
      if (stop) return;
      setStatus(s);
      if (s?.signedIn) setLink(undefined);
    };
    void tick();
    // Keep checking until the helper is running and signed in.
    const id = setInterval(() => {
      if (!stop) void tick();
    }, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [native]);

  const ready = !!status?.signedIn && status.planUsage && !!model;
  useEffect(() => onReady(ready), [ready, onReady]);

  useEffect(() => {
    if (!status?.signedIn) return;
    listModels()
      .then((m) => {
        setModels(m);
        setError(undefined);
        if (m.length && !m.some((x) => x.slug === model)) onModel(m[0].slug);
      })
      .catch((e) => setError(chatgptErrorMessage(e)));
    // Load once per sign-in.
  }, [status?.signedIn, status?.email]);

  const box = 'flex flex-col gap-3 rounded-xl bg-ink p-4 text-[14px]';
  if (native)
    return (
      <div className={box}>
        <p className="m-0 text-soft">ChatGPT plan chat works on a computer for now: it needs a small helper running next to the app (<code>npm run chatgpt</code>). On the phone, use Claude with an API key or the “Open in ChatGPT” button below.</p>
      </div>
    );
  if (status === undefined) return <div className={`${box} text-muted`}>Looking for the ChatGPT helper…</div>;
  if (status === null)
    return (
      <div className={box}>
        <p className="m-0 text-soft">
          To use your ChatGPT plan, start the helper in a terminal in the project folder and leave it running:
        </p>
        <code className="self-start rounded bg-raised px-2 py-1">npm run chatgpt</code>
        <p className="m-0 text-[12px] text-muted">It signs you in through OpenAI and keeps the tokens in a file on this computer, not in the browser. This panel connects as soon as it’s running.</p>
      </div>
    );
  if (status.refused)
    return (
      <div className={box}>
        <p className="m-0 text-soft">{`The helper is running but refuses this page's address (${location.origin}). Restart it with the latest version (Ctrl+C, then npm run chatgpt), or add the address with CHATGPT_BRIDGE_ORIGINS.`}</p>
      </div>
    );
  if (!status.signedIn)
    return (
      <div className={box}>
        <p className="m-0 text-soft">The helper is running. Sign in with your ChatGPT account to let the deck chat use your plan.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={async () => {
              setError(undefined);
              try {
                setLink(await startSignIn());
              } catch (e) {
                setError(chatgptErrorMessage(e));
              }
            }}
          >
            Sign in with ChatGPT
          </Button>
        </div>
        {link && (
          <p className="m-0 text-[12px] text-muted">
            A browser tab should have opened. If not,{' '}
            <a href={link} target="_blank" rel="noopener noreferrer" className="text-bone underline underline-offset-2">
              open the sign-in page
            </a>
            . This panel updates when you’re done.
          </p>
        )}
        {error && <p className="m-0 text-[13px] text-minus">{error}</p>}
      </div>
    );
  return (
    <div className={box}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-soft">{`Signed in to ChatGPT${status.email ? ` as ${status.email}` : ''}.`}</span>
        <Button
          variant="ghost"
          className="min-h-9 px-3 text-[13px]"
          onClick={async () => {
            await signOut().catch(() => undefined);
            setStatus(await bridgeStatus());
          }}
        >
          Sign out
        </Button>
      </div>
      {!status.planUsage && <p className="m-0 text-[13px] text-minus">ChatGPT didn’t grant plan usage to this app. Sign out and sign in again, and allow it.</p>}
      {models.length > 0 && (
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-muted">Model</span>
          <select className={fieldClass} value={model} onChange={(e) => onModel(e.target.value)}>
            {models.map((m) => (
              <option key={m.slug} value={m.slug}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="m-0 text-[12px] text-muted">Uses your plan’s limits (shared with ChatGPT itself), not pay-per-use. Web search is off for ChatGPT.</p>
      {error && <p className="m-0 text-[13px] text-minus">{error}</p>}
    </div>
  );
}

const pill = (plus: boolean) => `rounded-full px-2.5 py-0.5 ${plus ? 'bg-plus-bg text-plus' : 'bg-minus-bg text-minus'}`;

function NoteText({ label, text, replaces }: { label: string; text: string; replaces: boolean }) {
  return (
    <div className="mb-3">
      <div className="mb-1 text-[13px] font-semibold text-soft">
        {label}
        {replaces && <span className="font-normal text-muted"> · replaces yours</span>}
      </div>
      <p className="m-0 whitespace-pre-line text-[14px] leading-relaxed">{text}</p>
    </div>
  );
}

function ProposalCard({ p, deck, applied, fits, onApply }: { p: Proposal; deck: Deck; applied: boolean; fits: boolean; onApply: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const done = p.kind === 'changes' ? 'Applied to your unsaved changes' : p.kind === 'notes' ? 'Saved to your strategy notes' : 'Saved to your sideboard guides';
  const replacesGuide = p.kind === 'guide' && deck.sideboardGuides.some((g) => g.opponent.trim().toLowerCase() === p.opponent.toLowerCase());
  return (
    <div className="rounded-xl border border-line bg-ink p-4">
      {p.kind === 'changes' && (
        <>
          <div className="mb-1 font-semibold">{p.title}</div>
          {p.reason && <p className="m-0 mb-3 text-[13px] text-soft">{p.reason}</p>}
          <ul className="m-0 mb-3 flex list-none flex-wrap gap-1.5 p-0 text-[13px]">
            {p.changes.map((c, i) => (
              <li key={i} className={pill(c.delta > 0)}>
                {`${formatChange(c)}${c.board === 'side' ? ' (side)' : ''}`}
              </li>
            ))}
          </ul>
        </>
      )}
      {p.kind === 'notes' && (
        <>
          <div className="mb-1 font-semibold">Strategy notes</div>
          {p.reason && <p className="m-0 mb-3 text-[13px] text-soft">{p.reason}</p>}
          {p.gamePlan && <NoteText label="Game plan" text={p.gamePlan} replaces={!!deck.gamePlan.trim()} />}
          {p.mulligan && <NoteText label="Mulligan" text={p.mulligan} replaces={!!deck.mulligan.trim()} />}
        </>
      )}
      {p.kind === 'guide' && (
        <>
          <div className="mb-2 font-semibold">
            {`Sideboard plan vs ${p.opponent}`}
            {replacesGuide && <span className="text-[13px] font-normal text-muted"> · replaces yours</span>}
          </div>
          <ul className="m-0 mb-3 flex list-none flex-wrap gap-1.5 p-0 text-[13px]">
            {p.in.map((e) => (
              <li key={`in-${e.name}`} className={pill(true)}>{`+${e.quantity} ${e.name}`}</li>
            ))}
            {p.out.map((e) => (
              <li key={`out-${e.name}`} className={pill(false)}>{`−${e.quantity} ${e.name}`}</li>
            ))}
          </ul>
          {p.notes && <p className="m-0 mb-3 whitespace-pre-line text-[14px] leading-relaxed">{p.notes}</p>}
        </>
      )}
      {applied ? (
        <span className="text-[13px] font-semibold text-plus">{done}</span>
      ) : fits ? (
        <Button
          variant="outline"
          className="min-h-9 px-4 text-[13px]"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onApply();
            } finally {
              setBusy(false);
            }
          }}
        >
          Apply
        </Button>
      ) : (
        <span className="text-[13px] text-muted">The deck has changed, so this no longer fits.</span>
      )}
    </div>
  );
}

type DirectionsProposal = Extract<Proposal, { kind: 'directions' }>;

function DirectionsCard({ p, chosen, disabled, onChoose }: { p: DirectionsProposal; chosen: number | null; disabled: boolean; onChoose: (i: number) => void }) {
  return (
    <div className="flex flex-col gap-2">
      {p.directions.map((d, i) => (
        <div key={i} className={`rounded-xl border bg-ink p-4 ${chosen === i ? 'border-bone' : 'border-line'} ${chosen !== null && chosen !== i ? 'opacity-60' : ''}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className="flex items-center gap-2 font-semibold">
              {d.title}
              {d.colors.map((c) => (
                <span key={c} className="size-3 rounded-full" style={{ background: `var(--color-mana-${c.toLowerCase()})` }} aria-hidden="true" />
              ))}
            </span>
            {d.cost !== undefined && <span className="whitespace-nowrap text-[13px] tabular-nums text-muted">{`≈ $${Math.round(d.cost)}`}</span>}
          </div>
          <p className="m-0 mb-2 text-[13px] text-soft">{d.summary}</p>
          {d.keyCards.length > 0 && (
            <p className="m-0 mb-3 text-[13px] leading-relaxed">
              {d.keyCards.map((n, j) => (
                <span key={n}>
                  {j ? ', ' : ''}
                  <CardName name={n} />
                </span>
              ))}
            </p>
          )}
          {chosen === i ? (
            <span className="text-[13px] font-semibold text-plus">Chosen</span>
          ) : chosen === null ? (
            <Button variant="outline" className="min-h-9 px-4 text-[13px]" disabled={disabled} onClick={() => onChoose(i)}>
              Go with this
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Handoff({ meta, main, side }: { meta: DeckMeta; main: ResolvedEntry[]; side: ResolvedEntry[] }) {
  const [note, setNote] = useState<string>();
  const open = async (h: (typeof HANDOFFS)[number]) => {
    const prompt = handoffPrompt(meta, main, side);
    let copied = false;
    try {
      await navigator.clipboard.writeText(prompt);
      copied = true;
    } catch {
      /* clipboard blocked: the link alone may still carry it */
    }
    const fits = prompt.length <= MAX_LINK_CHARS;
    const url = fits ? `${h.url}?${h.param}=${encodeURIComponent(prompt)}` : h.url;
    window.open(url, '_blank', 'noopener,noreferrer');
    setNote(fits ? (copied ? 'Opened with your deck filled in (also copied, in case it doesn’t appear).' : 'Opened with your deck filled in.') : copied ? 'The deck is too long for a link, so it’s copied: paste it into the chat.' : 'Couldn’t copy the deck. Allow clipboard access and try again.');
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted">No API key? Use your subscription:</span>
        {HANDOFFS.map((h) => (
          <Button key={h.id} variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => void open(h)}>
            {h.label}
          </Button>
        ))}
      </div>
      {note && <p className="m-0 text-[12px] text-muted" role="status">{note}</p>}
    </div>
  );
}

export function DeckChat({ deck, main, side, owned, open, onClose }: { deck: Deck; main: ResolvedEntry[]; side: ResolvedEntry[]; owned?: Map<string, number>; open: boolean; onClose: () => void }) {
  const editor = useEditor();
  const chat = useDeckChat(deck.id);
  const [settings, setSettings] = useState(loadSettings);
  const [editingSettings, setEditingSettings] = useState(false);
  const [provider, setProviderState] = useState<Provider>(() => {
    const p = readLocal(PROVIDER_STORAGE) as Provider;
    return PROVIDERS.includes(p) && !(p === 'chatgpt' && Capacitor.isNativePlatform()) ? p : 'claude';
  });
  const [openai, setOpenai] = useState(loadOpenAISettings);
  const [gptModel, setGptModelState] = useState(() => readLocal(CHATGPT_MODEL_STORAGE) ?? '');
  const [gptReady, setGptReady] = useState(false);
  const setProvider = (p: Provider) => {
    setProviderState(p);
    writeLocal(PROVIDER_STORAGE, p);
    setError(undefined);
  };
  const setGptModel = (m: string) => {
    setGptModelState(m);
    writeLocal(CHATGPT_MODEL_STORAGE, m);
  };
  const [web, setWeb] = useState(() => {
    try {
      return localStorage.getItem(WEB_STORAGE) === '1';
    } catch {
      return false;
    }
  });
  const [input, setInput] = useState('');
  const [live, setLive] = useState<Msg[] | null>(null);
  const [partial, setPartial] = useState('');
  const [tool, setTool] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Tools read the deck at the moment they run, unsaved edits and applied proposals included.
  const listsRef = useRef(editor.lists);
  listsRef.current = editor.lists;

  const meta: DeckMeta = deck;
  const messages = live ?? chat?.messages ?? [];
  const items = useMemo(() => transcript(messages), [messages]);
  const running = live !== null;
  const applied = new Set(chat?.applied ?? []);
  const building = deck.status === 'building' && !!deck.brief;
  // Card proposals not applied yet, for "Add all" while building.
  const pending = items.flatMap((it) => (it.kind === 'proposal' && it.proposal.kind === 'changes' && !applied.has(it.proposal.id) ? [it.proposal] : []));

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length, partial, tool]);
  useEffect(() => () => abort.current?.abort(), []);

  // Opening jumps to the latest message and puts the cursor in the box; Escape closes.
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    inputRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const env: ToolEnv = {
    format: deck.format,
    lists: () => clean(listsRef.current),
    resolve: resolveCards,
    search: (q) => searchCards(q),
    owned,
    brief: building ? deck.brief : undefined,
  };

  const send = async (text: string, opts: { maxSteps?: number; applied?: string[] } = {}) => {
    const question = text.trim();
    if (!question || running || chat === undefined) return;
    if (provider === 'claude' && !settings.apiKey) {
      setEditingSettings(true);
      return;
    }
    if ((provider === 'chatgpt' && !gptReady) || (provider === 'openai' && !(openai.apiKey && openai.model))) {
      setEditingSettings(true);
      return;
    }
    setError(undefined);
    setInput('');
    const now = clean(editor.lists);
    const context = !chat?.seen ? deckSnapshot(meta, main, side, owned) : deckUpdate(meta, chat.seen, main, side, chat.seenNotes, owned);
    const userContent: Anthropic.Beta.BetaContentBlockParam[] = [...(context ? [{ type: 'text' as const, text: context }] : []), { type: 'text', text: question }];

    const ctrl = new AbortController();
    abort.current = ctrl;
    let latest: Msg[] = chat?.messages ?? [];
    let spent = 0;
    setLive(latest);
    const callbacks = {
      onMessages: (m: Msg[]) => {
        latest = m;
        setLive(m);
      },
      onPartial: setPartial,
      onTool: setTool,
      onUsage: (u: { cost: number }) => (spent = u.cost),
    };
    try {
      const r =
        provider === 'chatgpt'
          ? await runTurnChatGPT({ route: { kind: 'plan' }, model: gptModel, history: latest, userContent, env, signal: ctrl.signal, callbacks, maxSteps: opts.maxSteps })
          : provider === 'openai'
          ? await runTurnChatGPT({ route: { kind: 'key', apiKey: openai.apiKey }, model: openai.model, history: latest, userContent, env, signal: ctrl.signal, callbacks, maxSteps: opts.maxSteps })
          : await runTurn({ settings, webSearch: web, history: latest, userContent, env, signal: ctrl.signal, callbacks, maxSteps: opts.maxSteps });
      latest = r.messages;
      if (r.problem) setError(r.problem);
    } catch (e) {
      setError(provider === 'claude' ? errorMessage(e) : chatgptErrorMessage(e, provider === 'openai' ? 'key' : 'plan'));
    } finally {
      const before = chat?.messages ?? [];
      const settled = settle(latest);
      // If Claude never answered (bad key, no connection), roll back and give the question back.
      const reached = settled.slice(before.length).some((m) => m.role === 'assistant');
      await saveDeckChat({
        deckId: deck.id,
        messages: reached ? settled : before,
        seen: reached ? now : (chat?.seen ?? null),
        seenNotes: reached ? notesText(meta) : chat?.seenNotes,
        applied: [...(chat?.applied ?? []), ...(opts.applied ?? [])],
        cost: (chat?.cost ?? 0) + spent,
        updatedAt: Date.now(),
      });
      if (!reached) setInput(question);
      setLive(null);
      setPartial('');
      setTool(null);
      abort.current = null;
    }
  };

  const markApplied = async (id: string) => {
    if (chat) await saveDeckChat({ ...chat, applied: [...chat.applied, id], updatedAt: Date.now() });
  };

  const apply = async (p: Proposal) => {
    if (p.kind === 'notes') {
      await updateDeck(deck.id, { ...(p.gamePlan ? { gamePlan: p.gamePlan } : {}), ...(p.mulligan ? { mulligan: p.mulligan } : {}) });
      return markApplied(p.id);
    }
    if (p.kind === 'guide') {
      const g = parseGuide(p, clean(editor.lists));
      if (typeof g === 'string') return;
      const same = deck.sideboardGuides.find((x) => x.opponent.trim().toLowerCase() === g.opponent.toLowerCase());
      const next: SideboardGuide = { id: same?.id ?? crypto.randomUUID(), ...g };
      await updateDeck(deck.id, { sideboardGuides: same ? deck.sideboardGuides.map((x) => (x.id === same.id ? next : x)) : [...deck.sideboardGuides, next] });
      return markApplied(p.id);
    }
    if (p.kind === 'directions') return; // chosen with chooseDirection
    // Use Scryfall's spelling so the deck shows the real card.
    const found = await resolveCards(p.changes.map((c) => c.name));
    const changes = p.changes.map((c) => ({ ...c, name: found.get(c.name)?.name ?? c.name }));
    if (typeof applyChanges(clean(editor.lists), changes) === 'string') return;
    for (const a of changeActions(changes)) editor.dispatch(a);
    await markApplied(p.id);
  };

  /** Apply every card proposal not applied yet, in order, skipping any that no longer fit. */
  const applyAll = async () => {
    let lists = clean(editor.lists);
    const ids: string[] = [];
    for (const p of pending) {
      const found = await resolveCards(p.changes.map((c) => c.name));
      const changes = p.changes.map((c) => ({ ...c, name: found.get(c.name)?.name ?? c.name }));
      const next = applyChanges(lists, changes);
      if (typeof next === 'string') continue;
      lists = next;
      for (const a of changeActions(changes)) editor.dispatch(a);
      ids.push(p.id);
    }
    if (chat && ids.length) await saveDeckChat({ ...chat, applied: [...chat.applied, ...ids], updatedAt: Date.now() });
  };

  /** Picking a direction sets the brief's colours and slot targets, then tells the chat. */
  const chooseDirection = async (p: DirectionsProposal, i: number) => {
    const d = p.directions[i];
    if (!deck.brief || running) return;
    await updateDeck(deck.id, { brief: { ...deck.brief, ...(d.targets ? { targets: d.targets } : {}), ...(d.colors.length ? { colors: d.colors } : {}) } });
    const targets = d.targets ? ` Slot targets are now ${SLOTS.map((k) => `${SLOT_NAMES[k]} ${d.targets![k]}`).join(', ')}.` : '';
    await send(`Let's go with “${d.title}”.${targets}`, { applied: [`${p.id}#${i}`] });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const clear = async () => {
    if (!confirm('Clear this conversation? The chat will start fresh next time.')) return;
    await clearDeckChat(deck.id);
    setError(undefined);
  };

  const model = MODELS.find((m) => m.id === settings.model)!;
  // Ready to chat with the chosen provider.
  const hasKey = provider === 'claude' ? !!settings.apiKey : provider === 'openai' ? !!(openai.apiKey && openai.model) : gptReady;
  const name = provider === 'claude' ? 'Claude' : 'ChatGPT';

  return (
    <aside
      id="deck-chat"
      aria-label="Discuss the deck"
      inert={!open}
      className={`fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-panel pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] shadow-[-16px_0_48px_rgba(0,0,0,0.5)] transition-transform duration-300 ease-out sm:w-[440px] ${open ? 'translate-x-0' : 'pointer-events-none translate-x-full'}`}
    >
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="m-0 font-display text-[19px] font-semibold">Discuss the deck</h2>
        <div className="flex flex-wrap items-center justify-end gap-1 text-[13px] text-muted">
          {hasKey && (
            <button type="button" className="cursor-pointer rounded-full border-0 bg-transparent px-2 py-1 text-[13px] text-soft hover:bg-raised" onClick={() => setEditingSettings((v) => !v)}>
              {provider === 'claude' ? `${model.label.replace('Claude ', '')} · ${settings.effort}` : `ChatGPT · ${provider === 'openai' ? openai.model : gptModel}`}
            </button>
          )}
          {!!chat?.cost && <span title="API cost of this conversation so far">{`$${chat.cost.toFixed(2)}`}</span>}
          {chat && chat.messages.length > 0 && !running && (
            <Button variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => void clear()}>
              Clear
            </Button>
          )}
          <button type="button" aria-label="Close the chat" title="Close (Esc)" className="grid size-9 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-soft hover:bg-raised" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
      </header>
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4" aria-live="polite">
        {(editingSettings || !hasKey) && !running && <ProviderPicker value={provider} onChange={setProvider} />}
        {provider === 'chatgpt' && (editingSettings || !hasKey) && <ChatGPTSetup model={gptModel} onModel={setGptModel} onReady={setGptReady} />}
        {provider === 'openai' && (editingSettings || !hasKey) && (
          <OpenAISettings
            value={openai}
            onCancel={hasKey ? () => setEditingSettings(false) : undefined}
            onSave={(s) => {
              saveOpenAISettings(s);
              setOpenai(s);
              setEditingSettings(false);
            }}
          />
        )}
        {provider === 'claude' && (editingSettings || !hasKey) && (
          <Settings
            value={settings}
            onCancel={hasKey ? () => setEditingSettings(false) : undefined}
            onSave={(s) => {
              saveSettings(s);
              setSettings(s);
              setEditingSettings(false);
            }}
          />
        )}

        {(items.length > 0 || running) && (
          <div className="flex flex-col gap-3">
            {items.map((it, i) => {
              if (it.kind === 'user')
                return (
                  <div key={i} className="max-w-[85%] self-end whitespace-pre-line rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-[15px]">
                    {it.text}
                  </div>
                );
              if (it.kind === 'note' || it.kind === 'activity')
                return (
                  <div key={i} className="text-[12px] text-muted">
                    {it.text}
                  </div>
                );
              if (it.kind === 'proposal') {
                const p = it.proposal;
                if (p.kind === 'directions') {
                  const pick = chat?.applied.find((a) => a.startsWith(`${p.id}#`));
                  return <DirectionsCard key={i} p={p} chosen={pick ? Number(pick.slice(p.id.length + 1)) : null} disabled={running || !building} onChoose={(n) => void chooseDirection(p, n)} />;
                }
                const lists = clean(editor.lists);
                const fits = p.kind === 'notes' || typeof (p.kind === 'guide' ? parseGuide(p, lists) : applyChanges(lists, p.changes)) !== 'string';
                return <ProposalCard key={i} p={p} deck={deck} applied={applied.has(p.id)} fits={fits} onApply={() => apply(p)} />;
              }
              return (
                <div key={i} className="max-w-[95%] text-[15px]">
                  <Markdown text={it.text} />
                  {it.sources.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-x-3 text-[12px] text-muted">
                      {it.sources.slice(0, 6).map((s) => (
                        <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="text-muted underline underline-offset-2 hover:text-bone">
                          {s.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {partial && (
              <div className="max-w-[95%] text-[15px]">
                <Markdown text={partial} />
              </div>
            )}
            {running && !partial && <div className="text-[13px] text-muted">{tool ? (TOOL_LABELS[tool] ?? 'Working…') : 'Thinking…'}</div>}
          </div>
        )}

        {items.length === 0 && !running && hasKey && building && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[15px] text-soft">{`You're building this deck from scratch. ${name} sees your brief, your budget and the slots, searches for real cards with prices, and suggests cards you can add.`}</p>
            <div className="flex flex-wrap gap-1.5">
              {BUILD_ACTIONS.map((a) => (
                <button key={a.label} type="button" className={chip(false)} onClick={() => void send(a.text, { maxSteps: a.maxSteps })}>
                  {a.label}
                </button>
              ))}
            </div>
            <p className="m-0 text-[12px] text-muted">“Draft the rest” runs many steps in one go, so it costs more than a normal question.</p>
          </div>
        )}

        {items.length === 0 && !running && hasKey && !building && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[15px] text-soft">{`Ask about the deck. ${name} sees the list, your notes and these stats, can search for cards and test changes, and suggests swaps you can apply.`}</p>
            <div className="flex flex-wrap gap-1.5">
              {STARTERS.map((s) => (
                <button key={s} type="button" className={chip(false)} onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="m-0 rounded-xl bg-minus-bg px-4 py-3 text-sm text-minus">
            {error}
          </p>
        )}

        <div className="mt-auto">
          <Handoff meta={meta} main={main} side={side} />
        </div>
      </div>

      {hasKey && (
        <div className="border-t border-line px-4 py-3">
          {building && items.length > 0 && !running && (
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Building actions">
              {pending.length > 1 && (
                <button type="button" className={chip(true)} onClick={() => void applyAll()}>
                  {`Add all ${pending.length} proposals`}
                </button>
              )}
              {BUILD_ACTIONS.slice(1).map((a) => (
                <button key={a.label} type="button" className={chip(false)} onClick={() => void send(a.text, { maxSteps: a.maxSteps })}>
                  {a.label}
                </button>
              ))}
            </div>
          )}
          <form onSubmit={submit} className="flex flex-col gap-2">
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                className={`${fieldClass} max-h-48 min-h-11 resize-y`}
                rows={2}
                placeholder={building ? 'Ask about building this deck…' : 'Ask about this deck…'}
                value={input}
                disabled={running}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
              />
              {running ? (
                <Button variant="outline" onClick={() => abort.current?.abort()}>
                  Stop
                </Button>
              ) : (
                <Button type="submit" disabled={!input.trim() || chat === undefined}>
                  Send
                </Button>
              )}
            </div>
            {provider === 'claude' && (
            <label className="flex cursor-pointer items-center gap-2 self-start text-[13px] text-soft">
              <input
                type="checkbox"
                className="accent-[var(--deck-accent)]"
                checked={web}
                onChange={(e) => {
                  setWeb(e.target.checked);
                  try {
                    localStorage.setItem(WEB_STORAGE, e.target.checked ? '1' : '0');
                  } catch {
                    /* storage blocked */
                  }
                }}
              />
              Let Claude search the web (current metagame; about $0.01 per search)
            </label>
            )}
          </form>
        </div>
      )}
    </aside>
  );
}
