// Draft-editing state for the deck page: undoable edits, swap mode, hover
// previews and keyboard shortcuts. Rows and panels reach it through context.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Deck } from '../../data/db';
import { diffDeck, withoutEmpty, type Board, type CardChange } from '../../lib/deckDiff';
import { draftReducer, rebaseDraft, startDraft, type CardRef, type DraftAction, type DraftState, type Lists } from '../../lib/draft';
import { loadDraft, storeDraft } from '../../lib/draftStore';

/** A single +1 / −1 / move the pointer is resting on, for the live impact preview. */
export interface HoverChange {
  name: string;
  board: Board;
  delta: number;
  /** For a move: the copy also lands on the other board. */
  moveTo?: Board;
}

export interface DeckEditor {
  lists: Lists;
  draft: DraftState | null;
  changes: CardChange[];
  dirty: boolean;
  /** The edits are safe on this device, so leaving the page doesn't lose them. */
  kept: boolean;
  /** When the edits were last touched, if they were made on an earlier visit. */
  keptFrom?: number;
  /** The reason typed for this change, saved with it. */
  note: string;
  setNote: (note: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: (action: DraftAction) => void;
  discard: () => void;
  /** Card picked to be swapped out; the next + or quick add completes the swap. */
  swapOut: CardRef | null;
  beginSwap: (ref: CardRef) => void;
  cancelSwap: () => void;
  /** Adds one copy, or completes a pending swap. */
  add: (name: string, board: Board) => void;
  hover: HoverChange | null;
  setHover: (h: HoverChange | null) => void;
  saved: Lists;
}

/** For one deck per mount: edits left unsaved on an earlier visit are picked up where they were. */
export function useDeckEditorState(deckId: string | undefined, deck: Deck | null | undefined): DeckEditor | null {
  const [restored] = useState(() => (deckId ? loadDraft(deckId) : undefined));
  const [draft, setDraft] = useState<DraftState | null>(restored?.draft ?? null);
  const [note, setNote] = useState(restored?.note ?? '');
  const [keptFrom, setKeptFrom] = useState(restored?.at);
  const [kept, setKept] = useState(true);
  const [swapOut, setSwapOut] = useState<CardRef | null>(null);
  const [hover, setHover] = useState<HoverChange | null>(null);

  const saved = useMemo<Lists | null>(() => (deck ? { main: deck.main, side: deck.side } : null), [deck]);
  // The deck was saved with other lists since the draft began: carry the edits over to them.
  const current = saved && draft ? rebaseDraft(draft, saved) : draft;
  if (current !== draft) {
    setDraft(current);
    if (!current) {
      setNote('');
      setKeptFrom(undefined);
    }
  }

  const lists = draft?.lists ?? saved;
  const changes = useMemo(() => (saved && draft ? diffDeck(saved, { main: withoutEmpty(draft.lists.main), side: withoutEmpty(draft.lists.side) }) : []), [saved, draft]);

  const dispatch = useCallback((action: DraftAction) => setDraft((d) => (d || saved ? draftReducer(d ?? startDraft(saved!), action) : d)), [saved]);
  const discard = useCallback(() => {
    setDraft(null);
    setSwapOut(null);
    setNote('');
    setKeptFrom(undefined);
    // Now rather than in the effect below, which doesn't run if the page is left at the same moment.
    if (deckId) storeDraft(deckId, undefined);
  }, [deckId]);

  const dirty = changes.length > 0;
  const stored = useRef<{ draft: DraftState; note: string } | undefined>(restored);
  useEffect(() => {
    if (!deckId || !saved) return;
    // Opening the page isn't an edit, so what was restored keeps its date.
    if (dirty && draft === stored.current?.draft && note === stored.current?.note) return;
    stored.current = dirty && draft ? { draft, note } : undefined;
    setKept(storeDraft(deckId, stored.current && { ...stored.current, at: Date.now() }));
  }, [deckId, saved, draft, note, dirty]);

  const add = useCallback(
    (name: string, board: Board) => {
      if (swapOut) {
        dispatch({ type: 'swap', out: swapOut, in: { name, board } });
        setSwapOut(null);
      } else dispatch({ type: 'adjust', name, board, delta: 1 });
    },
    [swapOut, dispatch],
  );

  if (!lists || !saved) return null;
  return {
    lists,
    draft,
    changes,
    dirty,
    kept,
    keptFrom,
    note,
    setNote,
    canUndo: !!draft?.past.length,
    canRedo: !!draft?.future.length,
    dispatch,
    discard,
    swapOut,
    beginSwap: setSwapOut,
    cancelSwap: () => setSwapOut(null),
    add,
    hover,
    setHover,
    saved,
  };
}

const EditorContext = createContext<DeckEditor | null>(null);
export const EditorProvider = EditorContext.Provider;

export function useEditor(): DeckEditor {
  const e = useContext(EditorContext);
  if (!e) throw new Error('useEditor outside EditorProvider');
  return e;
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Page-level shortcuts: undo/redo, "/" for quick add, Esc to cancel a swap. (Ctrl+Enter lives on the save bar, which owns the note.) */
export function useEditorShortcuts(editor: DeckEditor | null) {
  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && editor.swapOut) {
        editor.cancelSwap();
      } else if (typing(e.target)) {
        return;
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        editor.dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        editor.dispatch({ type: 'redo' });
      } else if (e.key === '/' && !mod) {
        e.preventDefault();
        document.getElementById('quick-add')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor]);
}
