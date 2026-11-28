# Planeswalk — MTG deck organizer

Personal organizer for constructed Magic decks: stats, draw odds, sideboard guides and strategy notes, with a card-art-forward ("Gallery") design.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # parser + probability tests
npm run build
```

- Card data and art come from the [Scryfall API](https://scryfall.com/docs/api) and are cached in the browser.
- Decks and collection live in the browser's IndexedDB (`src/data/db.ts`). All UI code goes through `src/data/repo.ts`.
- Optional cloud sync (Firebase, free Spark plan): sign in from the header and decks + collection sync between devices (`src/data/sync.ts`). Without a `.env.local` the app runs local-only.
- Design mockups: https://claude.ai/artifact/8UWTEDizTbxh8Cw9PxgGTR

## Cloud sync setup (once)

1. Create a project at https://console.firebase.google.com (no Google Analytics needed).
2. **Build → Authentication → Get started → Email/Password → Enable.**
3. **Build → Firestore Database → Create database** (any location, production mode).
4. **Project settings → Your apps → Web (`</>`)**, register an app, copy the config into `.env.local` (see `.env.example`).
5. Deploy the security rules: `npx firebase login`, then `npx firebase use --add` (pick the project), then `npm run deploy:rules`.

Run `npm run test:sync` to test sync against local emulators, or `npm run emulators` + `npm run dev:emulators` to click around without touching the real project.

## Android app (Capacitor)

Needs Android Studio (SDK + its bundled JDK).

```bash
npm run android:apk    # build web app, copy into android/, build debug APK
# → android/app/build/outputs/apk/debug/app-debug.apk
npm run android:open   # or open in Android Studio and Run on a plugged-in phone
```

Rebuild after any web change; the Firebase config is baked in at build time.

### Releasing an update to the phone

```bash
npm run android:release -- "What changed"    # 0.1.0 → 0.1.1 (--minor / --major for bigger bumps)
```

Builds the APK, commits and pushes the version bump, and publishes it as a GitHub release (needs
`gh auth login` once, and a clean working tree). The installed app checks the latest release when it
opens and offers the update. Build releases on the same machine each time: Android only accepts an
update signed with the same key (the debug key in `~/.android/debug.keystore`).

### App icon

Bloodbraid Elf art; see `resources/README.md` to change it or regenerate the icons.
