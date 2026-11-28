// Firebase connection, used only by ./sync and ./account. The config comes from
// VITE_FIREBASE_* variables (see .env.example); without them the app runs fully
// local, exactly as before.
import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, type Firestore } from 'firebase/firestore';

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
};

/** `npm run dev:emulators`: talk to the local Firebase emulators instead of the real project. */
const emulators = import.meta.env.DEV && env.VITE_FIREBASE_EMULATORS === '1';
if (emulators) Object.assign(config, { apiKey: 'demo-key', projectId: 'demo-planeswalk', appId: 'demo-app' });

export const cloudConfigured = Boolean(config.apiKey && config.projectId && config.appId);

let services: { auth: Auth; fs: Firestore } | undefined;

/** The Firebase services, or undefined when no project is configured. */
export function cloud() {
  if (!cloudConfigured) return undefined;
  if (!services) {
    const app = initializeApp(config);
    services = {
      // initializeAuth rather than getAuth: getAuth loads the popup/redirect helpers,
      // which hang inside the Android app's web view.
      auth: initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }),
      // Firestore keeps its own offline copy and a queue of unsent writes, so
      // edits made offline go up when the connection comes back.
      fs: initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
        ignoreUndefinedProperties: true,
      }),
    };
    if (emulators) {
      connectAuthEmulator(services.auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(services.fs, '127.0.0.1', 8080);
    }
  }
  return services;
}
