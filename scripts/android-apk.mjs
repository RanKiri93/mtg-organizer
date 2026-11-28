// Build the Android debug APK. Gradle 8.14 can't run on Java 25, so prefer the
// JDK bundled with Android Studio when it's installed in the usual place.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const studioJdk = process.platform === 'win32'
  ? 'C:\Program Files\Android\Android Studio\jbr'
  : process.platform === 'darwin'
    ? '/Applications/Android Studio.app/Contents/jbr/Contents/Home'
    : '/opt/android-studio/jbr';
const env = { ...process.env };
if (existsSync(studioJdk)) env.JAVA_HOME = studioJdk;

const android = join(import.meta.dirname, '..', 'android');
const win = process.platform === 'win32';
// Full path: Windows may not run scripts from the current folder by bare name.
const gradlew = join(android, win ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(win ? `"${gradlew}"` : gradlew, ['assembleDebug'], { cwd: android, env, stdio: 'inherit', shell: win });
if (r.status === 0) console.log('\nAPK: android/app/build/outputs/apk/debug/app-debug.apk');
process.exit(r.status ?? 1);
