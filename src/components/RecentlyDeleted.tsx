// Deleted decks on the library page: an Undo right after deleting, and a list
// of decks deleted in the last month that can be brought back.
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { DeletedDeck } from '../data/db';
import { forgetDeletedDeck, restoreDeck, useDeletedDecks } from '../data/repo';
import { storeDraft } from '../lib/draftStore';
import { forgetForms } from '../lib/formStore';
import { storeGame } from '../lib/game/keptGame';
import { TRASH_DAYS } from '../data/trash';
import { Button } from './ui';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const cards = (t: DeletedDeck) => t.deck.main.reduce((n, e) => n + e.quantity, 0);

function useRestore() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const restore = async (id: string) => {
    setBusy(id);
    setFailed(null);
    try {
      await restoreDeck(id);
      navigate(`/decks/${id}`);
    } catch {
      setFailed(id);
      setBusy(null);
    }
  };
  return { busy, failed, restore };
}

/** "Deleted X. Undo", shown when the deck page sent us here after a delete. */
export function UndoDelete() {
  const location = useLocation();
  const navigate = useNavigate();
  const trash = useDeletedDecks();
  const { busy, failed, restore } = useRestore();
  const id = (location.state as { deleted?: string } | null)?.deleted;
  const item = id ? trash?.find((t) => t.id === id) : undefined;
  if (!item) return null;
  const dismiss = () => navigate('.', { replace: true, state: null });
  return (
    <div role="status" className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-raised px-4 py-2.5">
      <span className="min-w-0 flex-1 text-[15px]">
        Deleted <strong>{item.deck.name}</strong>.{failed === item.id && <span className="text-minus"> Couldn't restore it. Try again.</span>}
      </span>
      <Button variant="outline" onClick={() => restore(item.id)} disabled={busy !== null}>
        {busy ? 'Restoring…' : 'Undo'}
      </Button>
      <Button variant="ghost" onClick={dismiss} aria-label="Dismiss">
        ✕
      </Button>
    </div>
  );
}

/** Decks deleted on this device in the last month, folded away at the bottom of the library. */
export function RecentlyDeleted() {
  const trash = useDeletedDecks();
  const { busy, failed, restore } = useRestore();
  if (!trash?.length) return null;
  const forget = (t: DeletedDeck) => {
    if (!confirm(`Delete “${t.deck.name}” for good? It can't be restored after this.`)) return;
    storeDraft(t.id, undefined);
    storeGame(t.id, undefined);
    forgetForms(t.id);
    void forgetDeletedDeck(t.id);
  };
  return (
    <details className="mt-10 rounded-[var(--radius-panel)] bg-panel px-5 py-4 sm:px-6">
      <summary className="cursor-pointer font-display text-[18px] font-semibold text-soft">
        Recently deleted <span className="text-muted">· {trash.length}</span>
      </summary>
      <p className="m-0 mt-2 text-[13px] text-muted">Decks you deleted on this device stay here for {TRASH_DAYS} days, with their notes, history and match results.</p>
      <ul className="m-0 mt-3 list-none divide-y divide-line p-0">
        {trash.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[16px] font-semibold">{t.deck.name}</div>
              <div className="text-[13px] text-muted">
                {t.deck.format[0].toUpperCase() + t.deck.format.slice(1)} · {cards(t)} cards · deleted {dateFormat.format(t.deletedAt)}
                {failed === t.id && <span className="text-minus"> · Couldn't restore it. Try again.</span>}
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => restore(t.id)} disabled={busy !== null}>
                {busy === t.id ? 'Restoring…' : 'Restore'}
              </Button>
              <Button variant="ghost" onClick={() => forget(t)} disabled={busy !== null}>
                Delete for good
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
