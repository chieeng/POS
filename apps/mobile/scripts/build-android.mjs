/**
 * Builds the Android app: `npm run android -w apps/mobile -- staging` (or production, local).
 * The debug APK lands in apps/mobile/build/. Needs JDK 21 and the Android SDK (ANDROID_HOME).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] ?? 'staging';
const windows = process.platform === 'win32';

function run(command, cwd) {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, POS_TARGET: target },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('npx cap sync android', root);
run(
  `${windows ? '.\\gradlew.bat' : './gradlew'} assembleDebug --console=plain`,
  join(root, 'android'),
);

const apk = join(root, 'build', `pos-${target}.apk`);
mkdirSync(dirname(apk), { recursive: true });
copyFileSync(join(root, 'android/app/build/outputs/apk/debug/app-debug.apk'), apk);
console.log(`Built ${apk}`);
