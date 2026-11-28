import { useEffect, useRef, useState, type FormEvent } from 'react';
import { authMessage, cloudConfigured, resetPassword, signIn, signOut, signUp, useUser } from '../data/account';
import { useSyncStatus, type SyncState } from '../data/sync';
import { Button, fieldClass } from './ui';

const STATE: Record<SyncState, { label: string; dot: string }> = {
  off: { label: 'Not syncing', dot: 'bg-muted' },
  connecting: { label: 'Connecting…', dot: 'bg-mana-w animate-pulse' },
  uploading: { label: 'Saving…', dot: 'bg-mana-u animate-pulse' },
  synced: { label: 'Synced', dot: 'bg-mana-g' },
  offline: { label: 'Offline: changes will upload later', dot: 'bg-mana-w' },
  error: { label: 'Sync problem', dot: 'bg-mana-r' },
};

/** Header button showing sync state; opens sign-in / account details. */
export function AccountButton() {
  const user = useUser();
  const sync = useSyncStatus();
  const [open, setOpen] = useState(false);
  if (!cloudConfigured || user === undefined) return null;

  const s = user ? STATE[sync.state] : undefined;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-transparent px-4 text-[15px] text-soft hover:bg-panel"
      >
        {s ? (
          <>
            <span aria-hidden="true" className={`size-2.5 rounded-full ${s.dot}`} />
            <span className="max-sm:sr-only">{sync.state === 'synced' ? 'Synced' : s.label.split(':')[0]}</span>
            <span className="sm:sr-only">Account</span>
          </>
        ) : (
          'Sign in'
        )}
      </button>
      <AccountDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function AccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const user = useUser();
  const sync = useSyncStatus();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="account-title"
      className="m-auto w-[min(440px,calc(100vw-32px))] max-w-none rounded-[var(--radius-hero)] border border-line bg-panel p-0 text-bone shadow-2xl backdrop:bg-ink/75 backdrop:backdrop-blur-sm"
    >
      <div className="flex flex-col gap-5 p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="account-title" className="m-0 font-display text-[26px] font-extrabold leading-tight tracking-tight">
            {user ? 'Cloud sync' : 'Sign in to sync'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-raised text-bone hover:bg-line">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {user ? (
          <>
            <div className="flex flex-col gap-1">
              <div className="text-[13px] text-muted">Signed in as</div>
              <div className="break-all">{user.email}</div>
            </div>
            <div className="flex items-start gap-2.5">
              <span aria-hidden="true" className={`mt-1.5 size-2.5 shrink-0 rounded-full ${STATE[sync.state].dot}`} />
              <div>
                <div>{STATE[sync.state].label}</div>
                {sync.error && <div className="mt-1 text-[13px] text-minus">{sync.error}</div>}
              </div>
            </div>
            <p className="m-0 text-[14px] text-muted">
              Decks and collection are saved on this device and in your account. Sign in with the same account on your phone or computer to see them there.
            </p>
            <Button variant="outline" onClick={() => signOut()}>
              Sign out
            </Button>
          </>
        ) : (
          <SignInForm />
        )}
      </div>
    </dialog>
  );
}

function SignInForm() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(undefined);
    try {
      await (mode === 'in' ? signIn : signUp)(email, password);
    } catch (err) {
      setMessage({ text: authMessage(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const forgot = async () => {
    if (!email.trim()) return setMessage({ text: 'Type your email first, then tap “Forgot password”.', error: true });
    try {
      await resetPassword(email);
      setMessage({ text: `Sent a reset link to ${email.trim()}.`, error: false });
    } catch (err) {
      setMessage({ text: authMessage(err), error: true });
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <p className="m-0 text-[14px] text-muted">
        Keep your decks and collection in the cloud and on every device. Anything already on this device is uploaded when you sign in.
      </p>
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] text-muted">Email</span>
        <input className={fieldClass} type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] text-muted">Password</span>
        <input
          className={fieldClass}
          type="password"
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          minLength={6}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {message && (
        <p role="status" className={`m-0 text-[14px] ${message.error ? 'text-minus' : 'text-plus'}`}>
          {message.text}
        </p>
      )}
      <button type="submit" disabled={busy} className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border-0 bg-bone px-5 text-[15px] font-semibold text-ink hover:bg-white disabled:opacity-50">
        {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
      </button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
        <button type="button" className="cursor-pointer border-0 bg-transparent p-2 text-soft underline-offset-4 hover:underline" onClick={() => (setMode(mode === 'in' ? 'up' : 'in'), setMessage(undefined))}>
          {mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </button>
        {mode === 'in' && (
          <button type="button" className="cursor-pointer border-0 bg-transparent p-2 text-soft underline-offset-4 hover:underline" onClick={forgot}>
            Forgot password
          </button>
        )}
      </div>
    </form>
  );
}
