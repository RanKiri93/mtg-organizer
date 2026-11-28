// Sign-in for cloud sync. Email and password, because it works the same in the
// browser and inside the Android app (Google's popup sign-in doesn't run in a
// web view). Signing in starts sync; signing out stops it and keeps the local copy.
import { useSyncExternalStore } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  type User,
} from 'firebase/auth';
import { cloud, cloudConfigured } from './firebase';
import { startSync, stopSync } from './sync';

export { cloudConfigured };

/** `undefined` until Firebase has restored any saved session. */
let user: User | null | undefined = cloudConfigured ? undefined : null;
const listeners = new Set<() => void>();

const services = cloud();
if (services) {
  onAuthStateChanged(services.auth, (u) => {
    user = u;
    if (u) startSync(u.uid);
    else stopSync();
    listeners.forEach((l) => l());
  });
}

export const useUser = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => user,
  );

const auth = () => {
  if (!services) throw new Error('Cloud sync is not configured.');
  return services.auth;
};

export const signIn = (email: string, password: string) => signInWithEmailAndPassword(auth(), email.trim(), password);
export const signUp = (email: string, password: string) => createUserWithEmailAndPassword(auth(), email.trim(), password);
export const resetPassword = (email: string) => sendPasswordResetEmail(auth(), email.trim());
export const signOut = () => fbSignOut(auth());

/** Turn Firebase's error codes into something worth showing. */
export function authMessage(e: unknown): string {
  const code = (e as { code?: string }).code ?? '';
  const messages: Record<string, string> = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/invalid-email': 'That email address doesn’t look right.',
    'auth/user-not-found': 'No account with that email.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/email-already-in-use': 'There’s already an account with that email. Sign in instead.',
    'auth/weak-password': 'Use a password of at least 6 characters.',
    'auth/too-many-requests': 'Too many tries. Wait a minute and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/operation-not-allowed': 'Email sign-in isn’t enabled in the Firebase project yet.',
  };
  return messages[code] ?? (e instanceof Error ? e.message : 'Something went wrong.');
}
