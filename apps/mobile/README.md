# The phone app

An Android app (iOS later) that is a thin [Capacitor](https://capacitorjs.com) shell around the
**deployed** `apps/web`. It holds no copy of the web app.

## How it stays in step with the web app

The shell opens the site itself: staging (`dev`) or production (`main`). When Cloudflare Pages
deploys a new version, the app gets it exactly as a browser does: the service worker downloads it,
"New version ready" appears, and Reload shows it. No new APK, no store review, no copying.

A new APK is needed only when something in this folder changes (an icon, a permission, Capacitor).

**Why not put the built files inside the APK?** Every web change would then need a new APK on about
20 phones, or a paid live-update service. The app would also run from another address, which means
extra Turnstile hostnames, CORS for the connection check, and losing the `_headers` protections.

**What it means:** the first opening needs internet (the shell shows "Can't open the store app"
and tries again). After that the app opens and sells offline, like the installed web app.

## What the shell adds

An Android WebView lacks a few things a browser has. They are added in
`android/app/src/main/java/com/chieeng/pos/ShellPlugin.java`, so `apps/web` needs no code for them:

| Need                              | How                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------- |
| CSV and image downloads           | Saved into the phone's Downloads                                                  |
| `window.print()`                  | Android's print screen (also "Save as PDF")                                       |
| Location (clock-in)               | Android's own permission question, only when the app reads the location           |
| Photos                            | Android's photo picker                                                            |
| Status and gesture bars, keyboard | The shell keeps the page clear of them, light and dark                            |
| Back button                       | Goes back a page                                                                  |
| Session, offline list, outbox     | The WebView's own storage, kept across restarts and never put in Android's backup |
| Other sites, authenticator links  | Open outside the app                                                              |

Only the app's own address can talk to the shell; no other site or frame can.

The app and the browser on one phone keep **separate** data: signing in to the app counts as a new
device, and a sale waiting to sync in the browser stays there. Send everything before switching.

Android 10 or newer (current Chrome needs that too).

## Build it

Needs JDK 21 and the Android SDK (`ANDROID_HOME`), API 36.

```bash
npm install
npm run android -w apps/mobile -- staging      # or production, local
```

The APK lands in `apps/mobile/build/`. GitHub Actions (`mobile.yml`) builds it on every
push to `dev`: open the run, then Artifacts > `pos-staging-apk`.

The targets (id, name, address) are in `capacitor.config.ts`. They have different ids, so staging
and production can sit on one phone.

## Test it locally

Never test with real sales. The `local` target opens `http://localhost:4173`:

```bash
npx supabase start && npm run env:local
cd apps/web && NODE_ENV=development npx vite build --mode development && npx vite preview --port 4173
adb reverse tcp:4173 tcp:4173 && adb reverse tcp:54321 tcp:54321
npm run android -w apps/mobile -- local        # then: adb install apps/mobile/build/pos-local.apk
```

`NODE_ENV=development` lets the build talk to the local `http://` Supabase. Set
`VITE_SUPABASE_URL` to `http://localhost:54321` if the phone can't reach `127.0.0.1`.

## Signing

Android updates an installed app only when the new APK is signed with the same key, so the app has
one permanent key. The owner makes it **once**, on their own computer:

```bash
node apps/mobile/scripts/create-signing-key.mjs D:/POS-app-key
```

It writes the key and its password into that folder (never inside this repository) and into
GitHub's `android-signing` environment, which only `dev` and `v*` tags may use. It prints nothing
secret. Running it again uses the same key. Then:

- **Copy the folder to a second safe place.** GitHub can't show a secret again. If the key is lost,
  every phone must uninstall the app, which deletes sales not yet synced.
- **Never share it.** Whoever has it can make an app that Android accepts as an update of this one.

Pushes to `dev` then give a signed staging app, and a `v*` tag a signed production app (open the
"Phone app" run, then Artifacts). Pull requests, and builds without the key, make debug builds:
those are for testing, and a signed app can't be installed over them.

## Password links

One-time password links open in the browser, and work there. To have them open in the app, the
site must vouch for it with `apps/web/public/.well-known/assetlinks.json` holding the permanent
key's fingerprint. The app's side is ready.

## iOS

Not built or tested yet. The config has the setting service workers need. It takes a Mac (or a
GitHub macOS runner), `@capacitor/ios` with `npx cap add ios`, `WKAppBoundDomains` in `Info.plist`,
a Swift version of `ShellPlugin`, and a paid Apple developer account to put it on phones.
