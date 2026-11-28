import { useAvailableUpdate } from '../lib/appUpdate';

/** Shown in the Android app when a newer APK has been released. */
export function UpdateBanner() {
  const { release, dismiss } = useAvailableUpdate();
  if (!release) return null;
  return (
    <div role="status" className="mx-auto max-w-[1200px] px-4 pb-2 sm:px-6">
      <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-mana-u/50 bg-panel p-4">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Version {release.version} is available</div>
          {release.notes && <div className="mt-0.5 text-[14px] text-muted">{release.notes}</div>}
          <div className="mt-0.5 text-[13px] text-muted">You have {__APP_VERSION__}. Your decks stay where they are.</div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={dismiss} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border-0 bg-transparent px-4 text-[15px] text-soft hover:bg-raised">
            Later
          </button>
          {/* An external link: the app hands it to the browser, which downloads the APK. */}
          <a href={release.url} className="inline-flex min-h-11 items-center rounded-full bg-bone px-5 text-[15px] font-semibold text-ink no-underline hover:bg-white">
            Update
          </a>
        </div>
      </div>
    </div>
  );
}
