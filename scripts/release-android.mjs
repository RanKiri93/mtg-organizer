// Publish a new Android version as a GitHub release:
//   npm run android:release -- "What changed"          (bumps 0.1.0 → 0.1.1)
//   npm run android:release -- --minor "Big change"    (0.1.0 → 0.2.0)
// Bumps package.json, builds the APK, commits and pushes the bump, then creates
// release v<version> on that commit with the APK attached. Installed apps see
// it the next time they open. Needs the GitHub CLI, logged in (gh auth login).
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const level = args.includes('--major') ? 0 : args.includes('--minor') ? 1 : 2;
const notes = args.filter((a) => !a.startsWith('--')).join(' ').trim();

// No shell: it would split arguments with spaces ("Release 0.1.1"). Only npm,
// a .cmd script on Windows, needs one, and its arguments have no spaces.
const run = (cmd, cmdArgs, opts = {}) => execFileSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit', ...opts });
const read = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8' }).trim();

// A fresh install of the GitHub CLI isn't on PATH until a new terminal opens.
const ghDefault = 'C:/Program Files/GitHub CLI/gh.exe';
const gh = process.platform === 'win32' && existsSync(ghDefault) ? ghDefault : 'gh';
try {
  read(gh, ['auth', 'status']);
} catch {
  console.error('GitHub CLI is not logged in. Run: gh auth login');
  process.exit(1);
}

// Release from a clean tree, so the release commit is exactly what's built.
if (read('git', ['status', '--porcelain'])) {
  console.error('Commit or stash your changes first; the release is built from the current commit.');
  process.exit(1);
}

// 1. Bump the version.
const pkgPath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const previous = pkg.version;
const parts = previous.split('.').map(Number);
parts[level]++;
for (let i = level + 1; i < 3; i++) parts[i] = 0;
const version = parts.join('.');
const lockPath = join(root, 'package-lock.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const writeVersion = (v) => {
  writeFileSync(pkgPath, JSON.stringify({ ...pkg, version: v }, null, 2) + '\n');
  lock.version = v;
  if (lock.packages?.['']) lock.packages[''].version = v;
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
};
writeVersion(version);
console.log(`\nReleasing ${version}${notes ? `: ${notes}` : ''}\n`);

let committed = false;
try {
  // 2. Build the web app and the APK with the new version baked into both.
  run('npm', ['run', 'android:apk'], { shell: process.platform === 'win32' });
  const out = join(root, 'release');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  const apk = join(out, `planeswalk-${version}.apk`);
  copyFileSync(join(root, 'android/app/build/outputs/apk/debug/app-debug.apk'), apk);

  // 3. Commit and push the bump, then release that commit.
  run('git', ['commit', '-q', '-m', `Release ${version}`, '--', 'package.json', 'package-lock.json']);
  committed = true;
  run('git', ['push', '-q']);
  const sha = read('git', ['rev-parse', 'HEAD']);
  run(gh, ['release', 'create', `v${version}`, apk, '--title', `Planeswalk ${version}`, '--notes', notes || `Planeswalk ${version}`, '--target', sha]);
  console.log(`\nPublished ${version}.`);
} catch {
  if (committed) {
    console.error(`\nRelease ${version} is committed locally but not fully published. Finish by hand: git push, then gh release create v${version} release/planeswalk-${version}.apk`);
  } else {
    writeVersion(previous);
    console.error(`\nRelease failed; version reset to ${previous}.`);
  }
  process.exit(1);
}
