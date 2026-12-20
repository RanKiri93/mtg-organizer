import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { FORMATS, db, type Deck, type Format } from '../data/db';
import { createDeck, ensureCards, saveDeckList, useDeck } from '../data/repo';
import { cardKey, findCard, sameCard } from '../lib/scryfall';
import { formatDeck, parseDeck, renameCard, type DeckEntry } from '../lib/parseDeck';
import { isLand } from '../lib/stats';
import { mergeTypedList } from '../lib/formStore';
import { KeptNotice, useKeptForm } from '../components/keptForm';
import { CardSearch } from '../components/CardSearch';
import { NameFixes } from '../components/NameFixes';
import { Button, Panel, fieldClass } from '../components/ui';

const PLACEHOLDER = `4 Ragavan, Nimble Pilferer
4 Lightning Bolt
4 Counterspell
...

Sideboard
2 Blood Moon`;

/** Biggest non-land spell makes the best cover art. */
async function pickCover(main: DeckEntry[]): Promise<string | undefined> {
  const cards = await db.cards.bulkGet(main.map((e) => cardKey(e.name)));
  const spells = main.map((e, i) => ({ e, c: cards[i] })).filter((x) => x.c && !isLand(x.c));
  spells.sort((a, b) => b.c!.cmc - a.c!.cmc || b.e.quantity - a.e.quantity);
  return spells[0]?.e.name ?? main[0]?.name;
}

interface DeckForm {
  name: string;
  format: Format;
  archetype: string;
  description: string;
  list: string;
}
const NEW_DECK: DeckForm = { name: '', format: 'modern', archetype: '', description: '', list: '' };
const isDeckForm = (x: unknown): x is DeckForm => {
  const f = x as DeckForm | null;
  return !!f && [f.name, f.archetype, f.description, f.list].every((v) => typeof v === 'string') && FORMATS.includes(f.format);
};

/** Keyed by deck, so going from editing one deck to a new one starts with the right form. */
export function DeckEditor() {
  const { id } = useParams();
  return <LoadedEditor key={id ?? 'new'} id={id} />;
}

function LoadedEditor({ id }: { id: string | undefined }) {
  const existing = useDeck(id);
  if (id && existing === undefined) return null;
  if (id && existing === null) return <p className="text-soft">That deck doesn't exist.</p>;
  return <EditorForm existing={existing ?? undefined} />;
}

function EditorForm({ existing }: { existing: Deck | undefined }) {
  const navigate = useNavigate();
  const saved = useMemo<DeckForm>(
    () =>
      existing
        ? { name: existing.name, format: existing.format, archetype: existing.archetype, description: existing.description, list: formatDeck(existing.main, existing.side) }
        : NEW_DECK,
    [existing],
  );
  const { form, base, set, discard, finish, keptFrom } = useKeptForm(existing?.id ?? 'new', 'list', saved, isDeckForm);
  const { name, format, archetype, description, list } = form;
  /** The list was typed over an older version of the deck than the one saved now. */
  const changedElsewhere = !!existing && base.list !== saved.list;

  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Names Scryfall didn't know at the last save. */
  const [unknown, setUnknown] = useState<string[]>([]);

  const parsed = useMemo(() => parseDeck(list), [list]);
  const mainCount = parsed.main.reduce((n, e) => n + e.quantity, 0);
  const sideCount = parsed.side.reduce((n, e) => n + e.quantity, 0);
  // Names fixed in the list since the last save drop out of the list of unknown ones.
  const stillUnknown = useMemo(() => unknown.filter((n) => [...parsed.main, ...parsed.side].some((e) => sameCard(e.name, n))), [unknown, parsed]);

  const addCard = (board: 'main' | 'side') => (card: string) => {
    const main = [...parsed.main];
    const side = [...parsed.side];
    const target = board === 'main' ? main : side;
    const hit = findCard(target, card);
    if (hit) hit.quantity += 1;
    else target.push({ name: card, quantity: board === 'main' ? 4 : 1 });
    set({ list: formatDeck(main, side) });
  };

  const save = async () => {
    setProblem(undefined);
    setUnknown([]);
    if (!parsed.main.length) return setProblem('Add at least one card to the main deck.');
    setSaving(true);
    try {
      const notFound = await ensureCards([...parsed.main, ...parsed.side].map((e) => e.name));
      if (notFound.length) return setUnknown(notFound);
      const fields = { name: name.trim() || parsed.name || 'Untitled deck', format, archetype: archetype.trim(), description: description.trim(), main: parsed.main, side: parsed.side };
      if (existing) {
        const { main: _m, side: _s, ...details } = fields;
        const { main, side } = mergeTypedList(parseDeck(base.list), parsed, existing);
        const stillThere = existing.coverCard && main.some((e) => e.name === existing.coverCard);
        await saveDeckList(existing.id, { main, side }, 'Edited full list', {
          ...details,
          coverCard: stillThere ? existing.coverCard : await pickCover(main),
        });
        finish();
        navigate(`/decks/${existing.id}`);
      } else {
        const newId = await createDeck({ ...fields, coverCard: await pickCover(parsed.main) });
        finish();
        navigate(`/decks/${newId}`);
      }
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="m-0 mt-2 font-display text-[clamp(36px,6vw,64px)] font-extrabold leading-none tracking-tight">{existing ? 'Edit deck' : 'New deck'}</h1>
      <KeptNotice at={keptFrom} onDiscard={discard} />
      {changedElsewhere && !saving && (
        <p role="status" className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn">
          This deck's list was saved somewhere else since you started typing. Saving keeps those changes and adds yours.
        </p>
      )}

      <div className="flex flex-wrap gap-4">
        <Panel title="Details" className="flex-[1_1_320px]">
          <div className="flex flex-col gap-4">
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">Name</span>
              <input className={fieldClass} value={name} onChange={(e) => set({ name: e.target.value })} placeholder="Izzet Murktide" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-muted">Format</span>
                <select className={fieldClass} value={format} onChange={(e) => set({ format: e.target.value as Format })}>
                  {FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {f[0].toUpperCase() + f.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-muted">Archetype</span>
                <input className={fieldClass} value={archetype} onChange={(e) => set({ archetype: e.target.value })} placeholder="Tempo" />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">One-line pitch</span>
              <input className={fieldClass} value={description} onChange={(e) => set({ description: e.target.value })} placeholder="Cheap threats, cheap interaction…" />
            </label>
            <CardSearch label="Add to main deck" onPick={addCard('main')} />
            <CardSearch label="Add to sideboard" onPick={addCard('side')} />
          </div>
        </Panel>

        <Panel
          title="Decklist"
          action={
            <span className="text-[13px] text-muted">
              Main {mainCount} · Side {sideCount}
            </span>
          }
          className="flex-[2_1_480px]"
        >
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-muted">Paste a list from MTGO, Arena, Moxfield or MTGGoldfish. Put the sideboard after a "Sideboard" line or a blank line.</span>
            <textarea
              className={`${fieldClass} min-h-[420px] font-mono text-sm leading-relaxed`}
              value={list}
              onChange={(e) => {
                // An Arena export names its deck: use that until a name is typed.
                const listName = parseDeck(e.target.value).name;
                set({ list: e.target.value, ...(listName && !name.trim() && { name: listName }) });
              }}
              placeholder={PLACEHOLDER}
              spellCheck={false}
            />
          </label>
          {parsed.unparsed.length > 0 && (
            <p className="mt-3 text-sm text-minus">Couldn't read: {parsed.unparsed.slice(0, 5).join(' · ')}</p>
          )}
        </Panel>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={saving}>
          {saving ? 'Looking up cards…' : 'Save deck'}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            finish();
            navigate(-1);
          }}
        >
          Cancel
        </Button>
        {problem && (
          <p role="alert" className="m-0 text-sm text-minus">
            {problem}
          </p>
        )}
      </div>
      {stillUnknown.length > 0 && <NameFixes names={stillUnknown} onFix={(from, to) => set({ list: renameCard(list, from, to) })} />}
    </div>
  );
}
