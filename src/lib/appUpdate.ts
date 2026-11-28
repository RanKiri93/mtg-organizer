// "A new version is available" for the Android app. `npm run android:release`
// publishes the APK as a GitHub release; the installed app compares the latest
// release against its own version each time it opens or comes back to the
// foreground. The browser version is always current, so it never checks.
import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

export interface Release {
  version: string;
  /** Absolute URL of the APK. */
  url: string;
  notes?: string;
}

const LATEST_RELEASE = 'https://api.github.com/repos/RanKiri93/mtg-organizer/releases/latest';

/** Compare dotted version numbers: positive when a is newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

interface GitHubRelease {
  tag_name: string;
  body?: string | null;
  assets: { name: string; browser_download_url: string }[];
}

async function latestRelease(): Promise<Release | undefined> {
  const res = await fetch(LATEST_RELEASE, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) return undefined;
  const r = (await res.json()) as GitHubRelease;
  const apk = r.assets.find((a) => a.name.endsWith('.apk'));
  if (!apk) return undefined;
  return { version: r.tag_name.replace(/^v/, ''), url: apk.browser_download_url, notes: r.body?.split('\n')[0].trim() || undefined };
}

/** "Later" hides the banner until the app is next started. */
let dismissedThisRun: string | undefined;

/** The newer release, if there is one and it hasn't been put off this run. */
export function useAvailableUpdate() {
  const [release, setRelease] = useState<Release>();
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const check = () =>
      latestRelease()
        .then((r) => setRelease(r && compareVersions(r.version, __APP_VERSION__) > 0 && dismissedThisRun !== r.version ? r : undefined))
        .catch(() => {}); // offline: try again next time
    check();
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  const dismiss = () => {
    dismissedThisRun = release?.version;
    setRelease(undefined);
  };
  return { release, dismiss };
}
