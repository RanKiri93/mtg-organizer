// Turn the stored API conversation into what the chat shows: the player's
// messages, Claude's replies, short notes for tool use, and proposals.
import type Anthropic from '@anthropic-ai/sdk';
import { formatChange } from '../deckDiff';
import { parseChanges, readProposal, type Proposal } from './tools';

export type Item =
  | { kind: 'user'; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'assistant'; text: string; sources: { url: string; title: string }[] }
  | { kind: 'activity'; text: string }
  | { kind: 'proposal'; proposal: Proposal };

type Msg = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

function activity(name: string, input: unknown): string | null {
  const x = isObj(input) ? input : {};
  switch (name) {
    case 'search_cards':
      return `Searched cards: ${typeof x.query === 'string' ? x.query : '…'}`;
    case 'get_cards':
      return `Looked up ${Array.isArray(x.names) ? x.names.join(', ') : 'cards'}`;
    case 'evaluate_changes': {
      const c = parseChanges(x.changes);
      return `Checked ${typeof c === 'string' ? 'a change' : c.map(formatChange).join(', ')}`;
    }
    case 'web_search':
      return `Searched the web: ${typeof x.query === 'string' ? x.query : '…'}`;
    default:
      return null;
  }
}

export function transcript(messages: Msg[]): Item[] {
  const failed = new Set<string>();
  for (const m of messages)
    if (m.role === 'user' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_result' && b.is_error) failed.add(b.tool_use_id);

  const items: Item[] = [];
  for (const m of messages) {
    // Only the player's and Claude's turns are shown.
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const blocks: Block[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    if (m.role === 'user') {
      const typed: string[] = [];
      for (const b of blocks) {
        if (b.type !== 'text') continue;
        if (b.text.startsWith('<deck ')) items.push({ kind: 'note', text: 'Sent the deck, your notes and its stats' });
        else if (b.text.startsWith('<deck_update>')) items.push({ kind: 'note', text: 'Sent your deck changes' });
        else typed.push(b.text);
      }
      if (typed.length) items.push({ kind: 'user', text: typed.join('\n\n') });
      continue;
    }
    for (const b of blocks) {
      if (b.type === 'text') {
        const sources = (b.citations ?? []).flatMap((c: unknown) => (isObj(c) && typeof c.url === 'string' ? [{ url: c.url, title: typeof c.title === 'string' && c.title ? c.title : c.url }] : []));
        const prev = items.at(-1);
        // Cited text arrives as many small blocks; show one reply.
        if (prev?.kind === 'assistant') {
          prev.text += b.text;
          for (const s of sources) if (!prev.sources.some((p) => p.url === s.url)) prev.sources.push(s);
        } else items.push({ kind: 'assistant', text: b.text, sources: sources.filter((s, i) => sources.findIndex((t) => t.url === s.url) === i) });
      } else if (b.type === 'tool_use') {
        const p = readProposal(b);
        if (p) {
          if (!failed.has(b.id)) items.push({ kind: 'proposal', proposal: p });
        } else {
          const a = activity(b.name, b.input);
          if (a) items.push({ kind: 'activity', text: a });
        }
      } else if (b.type === 'server_tool_use') {
        const a = activity(b.name, b.input);
        if (a) items.push({ kind: 'activity', text: a });
      }
    }
  }
  return items;
}
