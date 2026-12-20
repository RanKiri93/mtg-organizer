// Save everything to one file, or bring a saved file back. Works the same with
// or without cloud sync: a backup is yours to keep wherever you like.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { createBackup, previewRestore, restoreBackup } from '../data/backup';
import { backupFileName, describeBackup, describePlan, parseBackup, planIsEmpty, type Backup, type RestorePlan } from '../lib/backup';
import { Button, fieldClass } from './ui';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

type Message = { text: string; error?: boolean };

/** Footer link that opens the dialog. */
export function BackupButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="min-h-11 cursor-pointer rounded-full border-0 bg-transparent px-4 text-[14px] text-muted underline-offset-4 hover:text-soft hover:underline">
        Back up or restore your data
      </button>
      {open && <BackupDialog onClose={() => setOpen(false)} />}
    </>
  );
}

async function saveFile(backup: Backup): Promise<Message> {
  const text = JSON.stringify(backup);
  const name = backupFileName(backup.savedAt);
  if (Capacitor.isNativePlatform()) {
    // The phone app can't download files; share the file if the phone allows it, or copy the text.
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return { text: 'Backup shared.' };
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return { text: 'Not shared.' };
      }
    }
    await navigator.clipboard.writeText(text);
    return { text: 'Backup copied. Paste it into a note or an email to yourself to keep it; paste it back below to restore it.' };
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { text: `Saved ${name} to your downloads.` };
}

function BackupDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Message>();
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [pending, setPending] = useState<{ backup: Backup; plan: RestorePlan }>();
  const [restoring, setRestoring] = useState(false);
  const [result, setResult] = useState<Message>();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const save = async () => {
    setSaving(true);
    setSaved(undefined);
    try {
      setSaved(await saveFile(await createBackup()));
    } catch (e) {
      setSaved({ text: `Couldn't save the backup: ${e instanceof Error ? e.message : String(e)}`, error: true });
    } finally {
      setSaving(false);
    }
  };

  const read = async (text: string) => {
    setPending(undefined);
    setResult(undefined);
    try {
      const backup = parseBackup(text);
      setPending({ backup, plan: await previewRestore(backup) });
    } catch (e) {
      setResult({ text: e instanceof Error ? e.message : String(e), error: true });
    }
  };

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await read(await file.text());
  };

  const restore = async () => {
    if (!pending) return;
    setRestoring(true);
    try {
      const done = await restoreBackup(pending.backup);
      setPending(undefined);
      setPasted('');
      setPasting(false);
      setResult({ text: planIsEmpty(done) ? 'Nothing needed restoring: everything was already here.' : `Restored. ${describePlan(done).join('. ')}.` });
    } catch (e) {
      setResult({ text: `Couldn't restore: ${e instanceof Error ? e.message : String(e)}`, error: true });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="backup-title"
      className="m-auto w-[min(520px,calc(100vw-32px))] max-w-none rounded-[var(--radius-hero)] border border-line bg-panel p-0 text-bone shadow-2xl backdrop:bg-ink/75 backdrop:backdrop-blur-sm"
    >
      <div className="flex flex-col gap-6 p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="backup-title" className="m-0 font-display text-[26px] font-extrabold leading-tight tracking-tight">
            Back up or restore
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <section className="flex flex-col gap-3">
          <h3 className="m-0 text-[17px] font-semibold">Save a backup</h3>
          <p className="m-0 text-[14px] text-muted">
            One file with all your decks (notes, sideboard plans, history and matches included), your collection, wish list and deck chats.
          </p>
          <div>
            <Button onClick={save} disabled={saving}>
              {saving ? 'Saving…' : Capacitor.isNativePlatform() ? 'Share or copy backup' : 'Save backup file'}
            </Button>
          </div>
          {saved && (
            <p role="status" className={`m-0 text-[14px] ${saved.error ? 'text-minus' : 'text-plus'}`}>
              {saved.text}
            </p>
          )}
        </section>

        <section className="flex flex-col gap-3 border-t border-line pt-5">
          <h3 className="m-0 text-[17px] font-semibold">Restore a backup</h3>
          <p className="m-0 text-[14px] text-muted">
            Brings back whatever in the backup is missing here. Nothing is deleted, and anything you changed here after the backup was made stays as it is.
          </p>
          {!pending && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-bone/40 bg-ink/40 px-5 text-[15px] font-semibold text-bone hover:bg-bone/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-mana-u">
                Choose a backup file
                <input type="file" accept=".json,application/json" className="sr-only" onChange={pick} />
              </label>
              <Button variant="ghost" aria-expanded={pasting} onClick={() => setPasting((p) => !p)}>
                Paste instead
              </Button>
            </div>
          )}
          {pasting && !pending && (
            <div className="flex flex-col gap-2">
              <label className="sr-only" htmlFor="backup-text">
                Backup text
              </label>
              <textarea id="backup-text" rows={4} className={`${fieldClass} font-mono text-[12px]`} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder='{"app":"planeswalk", …' />
              <div>
                <Button variant="outline" disabled={!pasted.trim()} onClick={() => read(pasted)}>
                  Check this backup
                </Button>
              </div>
            </div>
          )}
          {pending && (
            <div className="flex flex-col gap-3 rounded-2xl bg-ink p-4">
              <div>
                <div className="text-[13px] text-muted">{pending.backup.savedAt ? `Backup from ${dateFormat.format(pending.backup.savedAt)}` : 'Backup'}</div>
                <div>{describeBackup(pending.backup)}</div>
              </div>
              {planIsEmpty(pending.plan) ? (
                <p className="m-0 text-[14px] text-soft">Everything in this backup is already here, as new or newer. Nothing to restore.</p>
              ) : (
                <ul className="m-0 flex flex-col gap-1 pl-5 text-[14px] text-soft">
                  {describePlan(pending.plan).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-2">
                {!planIsEmpty(pending.plan) && (
                  <Button onClick={restore} disabled={restoring}>
                    {restoring ? 'Restoring…' : 'Restore'}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => setPending(undefined)}>
                  {planIsEmpty(pending.plan) ? 'Done' : 'Cancel'}
                </Button>
              </div>
            </div>
          )}
          {result && (
            <p role="status" className={`m-0 text-[14px] ${result.error ? 'text-minus' : 'text-plus'}`}>
              {result.text}
            </p>
          )}
        </section>
      </div>
    </dialog>
  );
}
