import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The phone app is a thin shell: it opens the deployed apps/web, so a web deploy reaches it the
 * same way it reaches a browser (the service worker and the "New version ready" bar). Nothing of
 * the web app is copied into it. See apps/mobile/README.md for why.
 */
const TARGETS = {
  production: { id: 'com.chieeng.pos', name: 'POS', url: 'https://pos-duz.pages.dev' },
  // Its own id, so it can sit next to the production app on one phone.
  staging: {
    id: 'com.chieeng.pos.staging',
    name: 'POS staging',
    url: 'https://dev.pos-duz.pages.dev',
  },
  // A build of apps/web served on this computer, for testing (README, "Test it locally").
  local: { id: 'com.chieeng.pos.local', name: 'POS local', url: 'http://localhost:4173' },
};

const target = process.env.POS_TARGET ?? 'staging';
if (!Object.hasOwn(TARGETS, target)) {
  throw new Error(`POS_TARGET must be one of: ${Object.keys(TARGETS).join(', ')}`);
}
const { id, name, url } = TARGETS[target as keyof typeof TARGETS];

const config: CapacitorConfig = {
  appId: id,
  appName: name,
  // Only the "no internet" page, for a first opening without a connection.
  webDir: 'www',
  server: { url, cleartext: target === 'local', errorPath: 'index.html' },
  android: { path: 'android', resolveServiceWorkerRequests: false },
  // The shell keeps the page clear of the status and gesture bars; the page itself needs no CSS.
  plugins: { SystemBars: { insetsHandling: 'native' } },
  // Service workers run in an iOS app only for app-bound domains (also WKAppBoundDomains).
  ios: { limitsNavigationsToAppBoundDomains: true },
};

export default config;
