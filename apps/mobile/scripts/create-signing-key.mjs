/**
 * Creates the Android app's permanent signing key, ONCE, and puts it in GitHub's secrets:
 *
 *   node apps/mobile/scripts/create-signing-key.mjs <folder outside the repository>
 *
 * The folder then holds the key and its password. Keep a copy somewhere else too: a lost key
 * means every phone has to uninstall the app before it can get a new one. Nothing secret is
 * printed. Needs JDK 21 (JAVA_HOME) and the GitHub CLI, signed in.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENVIRONMENT = 'android-signing';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const localOnly = args.includes('--local-only');
const folderArg = args.find((arg) => !arg.startsWith('--'));

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Runs a program without a shell; its input and environment never show in a command line. */
function run(command, commandArgs, { input, env } = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: repo,
    input,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    fail(`${command} failed:\n${result.stderr || result.stdout || result.error?.message}`);
  }
  return result.stdout;
}

if (!folderArg) fail('Say where to keep the key, for example D:\\POS-app-key');
const folder = resolve(folderArg);
const fromRepo = relative(repo, folder);
// On another drive `relative` gives a full path, which is outside too.
if (!fromRepo.startsWith('..') && resolve(fromRepo) !== fromRepo) {
  fail('The key must be kept outside the repository, which is public.');
}

const keyFile = join(folder, 'pos-app-key.p12');
const passwordFile = join(folder, 'pos-app-key-password.txt');
const keytool = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'keytool') : 'keytool';

// Check GitHub first, so a key is never made and then left half set up.
if (!localOnly) run('gh', ['auth', 'status']);

if (existsSync(keyFile) && existsSync(passwordFile)) {
  console.log('This folder already has the key: using it, not making a new one.');
} else if (existsSync(keyFile) || existsSync(passwordFile)) {
  fail('The folder has the key or its password, but not both. Nothing was changed.');
} else {
  mkdirSync(folder, { recursive: true });
  const password = randomBytes(24).toString('hex');
  writeFileSync(passwordFile, password, { flag: 'wx', mode: 0o600 });
  run(
    keytool,
    [
      ...['-genkeypair', '-keystore', keyFile, '-storetype', 'PKCS12', '-alias', 'pos'],
      ...['-keyalg', 'RSA', '-keysize', '4096', '-validity', '18250', '-dname', 'CN=POS'],
      ...['-storepass:env', 'POS_KEY_PASSWORD'],
    ],
    { env: { POS_KEY_PASSWORD: password } },
  );
  console.log(`Made the key in ${folder}`);
}
const password = readFileSync(passwordFile, 'utf8').trim();

if (!localOnly) {
  const name = run('gh', [
    'repo',
    'view',
    '--json',
    'nameWithOwner',
    '-q',
    '.nameWithOwner',
  ]).trim();
  // Only dev and release tags may use the key: never a pull request.
  run('gh', ['api', '-X', 'PUT', `repos/${name}/environments/${ENVIRONMENT}`, '--input', '-'], {
    input: JSON.stringify({
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    }),
  });
  const policies = `repos/${name}/environments/${ENVIRONMENT}/deployment-branch-policies`;
  const existing = JSON.parse(run('gh', ['api', policies])).branch_policies;
  for (const policy of [
    { name: 'dev', type: 'branch' },
    { name: 'v*', type: 'tag' },
  ]) {
    if (existing.some((one) => one.name === policy.name)) continue;
    run('gh', ['api', '-X', 'POST', policies, '--input', '-'], { input: JSON.stringify(policy) });
  }
  const secret = (secretName, value) =>
    run('gh', ['secret', 'set', secretName, '--env', ENVIRONMENT], { input: value });
  secret('ANDROID_KEY_BASE64', readFileSync(keyFile).toString('base64'));
  secret('ANDROID_KEY_PASSWORD', password);
  console.log('GitHub can now sign the app.');
}

const details = run(
  keytool,
  ['-list', '-v', '-keystore', keyFile, '-alias', 'pos', '-storepass:env', 'POS_KEY_PASSWORD'],
  { env: { POS_KEY_PASSWORD: password } },
);
// Public: it goes into assetlinks.json (README, "Password links").
console.log(`Fingerprint (not a secret): ${/SHA256:\s*([0-9A-F:]+)/.exec(details)?.[1]}`);
console.log(`Now copy the folder ${folder} to a second safe place.`);
