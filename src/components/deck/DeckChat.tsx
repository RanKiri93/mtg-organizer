// Talk the deck through with Claude: it sees the list, your notes and the
// app's numbers, can search cards and test changes, and offers proposals you
// apply to your unsaved edits. People without an API key can hand the deck
// to claude.ai or ChatGPT instead.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type Anthropic from '@anthropic-ai/sdk';
import type { Deck } from '../../data/db';
import { clearDeckChat, resolveCards, saveDeckChat, useDeckChat } from '../../data/repo';
import { MODELS, errorMessage, loadSettings, saveSettings, type ClaudeSettings, type Effort, type ModelId } from '../../lib/claudeShared';
import { deckSnapshot, deckUpdate, handoffPrompt, type DeckMeta } from '../../lib/deckChat/context';
import { runTurn, settle } from '../../lib/deckChat/agent';
import { applyChanges, changeActions, type Proposal, type ToolEnv } from '../../lib/deckChat/tools';
import { transcript } from '../../lib/deckChat/transcript';
import { formatChange, withoutEmpty } from '../../lib/deckDiff';
import type { Lists } from '../../lib/draft';
import { searchCards } from '../../lib/scryfall';
import type { ResolvedEntry } from '../../lib/stats';
import { Markdown } from '../Markdown';
import { Button, Panel, fieldClass } from '../ui';
import { useEditor } from './editor';

type Msg = Anthropic.Beta.BetaMessageParam;

const WEB_STORAGE = 'deck-chat-web-search';
const STARTERS = ["What are this deck's weak spots?", 'Is my mana base right?', 'Help me lower the curve', 'Budget upgrades under $5 a card'];
const TOOL_LABELS: Record<string, string> = {
  search_cards: 'Searching cards…',
  get_cards: 'Reading card text…',
  evaluate_changes: 'Testing a change…',
  propose_changes: 'Writing up a proposal…',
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

function ProposalCard({ p, applied, fits, onApply }: { p: Proposal; applied: boolean; fits: boolean; onApply: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="rounded-xl border border-line bg-ink p-4">
      <div className="mb-1 font-semibold">{p.title}</div>
      {p.reason && <p className="m-0 mb-3 text-[13px] text-soft">{p.reason}</p>}
      <ul className="m-0 mb-3 flex list-none flex-wrap gap-1.5 p-0 text-[13px]">
        {p.changes.map((c, i) => (
          <li key={i} className={`rounded-full px-2.5 py-0.5 ${c.delta > 0 ? 'bg-plus-bg text-plus' : 'bg-minus-bg text-minus'}`}>
            {`${formatChange(c)}${c.board === 'side' ? ' (side)' : ''}`}
          </li>
        ))}
      </ul>
      {applied ? (
        <span className="text-[13px] font-semibold text-plus">Applied to your unsaved changes</span>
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

export function DeckChat({ deck, main, side, owned }: { deck: Deck; main: ResolvedEntry[]; side: ResolvedEntry[]; owned?: Map<string, number> }) {
  const editor = useEditor();
  const chat = useDeckChat(deck.id);
  const [settings, setSettings] = useState(loadSettings);
  const [editingSettings, setEditingSettings] = useState(false);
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

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length, partial, tool]);
  useEffect(() => () => abort.current?.abort(), []);

  const env: ToolEnv = {
    format: deck.format,
    lists: () => clean(listsRef.current),
    resolve: resolveCards,
    search: (q) => searchCards(q),
    owned,
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || running || chat === undefined) return;
    if (!settings.apiKey) {
      setEditingSettings(true);
      return;
    }
    setError(undefined);
    setInput('');
    const now = clean(editor.lists);
    const context = !chat?.seen ? deckSnapshot(meta, main, side) : deckUpdate(meta, chat.seen, main, side);
    const userContent: Anthropic.Beta.BetaContentBlockParam[] = [...(context ? [{ type: 'text' as const, text: context }] : []), { type: 'text', text: question }];

    const ctrl = new AbortController();
    abort.current = ctrl;
    let latest: Msg[] = chat?.messages ?? [];
    let spent = 0;
    setLive(latest);
    try {
      const r = await runTurn({
        settings,
        webSearch: web,
        history: latest,
        userContent,
        env,
        signal: ctrl.signal,
        callbacks: {
          onMessages: (m) => {
            latest = m;
            setLive(m);
          },
          onPartial: setPartial,
          onTool: setTool,
          onUsage: (u) => (spent = u.cost),
        },
      });
      latest = r.messages;
      if (r.problem) setError(r.problem);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      const before = chat?.messages ?? [];
      const settled = settle(latest);
      // If Claude never answered (bad key, no connection), roll back and give the question back.
      const reached = settled.slice(before.length).some((m) => m.role === 'assistant');
      await saveDeckChat({
        deckId: deck.id,
        messages: reached ? settled : before,
        seen: reached ? now : (chat?.seen ?? null),
        applied: chat?.applied ?? [],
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

  const apply = async (p: Proposal) => {
    // Use Scryfall's spelling so the deck shows the real card.
    const found = await resolveCards(p.changes.map((c) => c.name));
    const changes = p.changes.map((c) => ({ ...c, name: found.get(c.name)?.name ?? c.name }));
    if (typeof applyChanges(clean(editor.lists), changes) === 'string') return;
    for (const a of changeActions(changes)) editor.dispatch(a);
    if (chat) await saveDeckChat({ ...chat, applied: [...chat.applied, p.id], updatedAt: Date.now() });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const clear = async () => {
    if (!confirm('Clear this conversation? Claude will start fresh next time.')) return;
    await clearDeckChat(deck.id);
    setError(undefined);
  };

  const model = MODELS.find((m) => m.id === settings.model)!;
  const hasKey = !!settings.apiKey;

  return (
    <Panel
      title="Discuss with Claude"
      className="w-full"
      action={
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          {hasKey && (
            <button type="button" className="cursor-pointer rounded-full border-0 bg-transparent px-2 py-1 text-[13px] text-soft hover:bg-raised" onClick={() => setEditingSettings((v) => !v)}>
              {`${model.label.replace('Claude ', '')} · ${settings.effort}`}
            </button>
          )}
          {!!chat?.cost && <span title="API cost of this conversation so far">{`$${chat.cost.toFixed(2)}`}</span>}
          {chat && chat.messages.length > 0 && !running && (
            <Button variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => void clear()}>
              Clear
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {(editingSettings || !hasKey) && (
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
          <div ref={scroller} className="flex max-h-[560px] flex-col gap-3 overflow-y-auto pr-1" aria-live="polite">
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
                const fits = typeof applyChanges(clean(editor.lists), it.proposal.changes) !== 'string';
                return <ProposalCard key={i} p={it.proposal} applied={applied.has(it.proposal.id)} fits={fits} onApply={() => apply(it.proposal)} />;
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

        {items.length === 0 && !running && hasKey && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[15px] text-soft">Ask about the deck. Claude sees the list, your notes and these stats, can search for cards and test changes, and suggests swaps you can apply.</p>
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

        {hasKey && (
          <form onSubmit={submit} className="flex flex-col gap-2">
            <div className="flex items-end gap-2">
              <textarea
                className={`${fieldClass} min-h-11 resize-y`}
                rows={2}
                placeholder="Ask about this deck…"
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
          </form>
        )}

        <Handoff meta={meta} main={main} side={side} />
      </div>
    </Panel>
  );
}
