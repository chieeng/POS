# Security review: OWASP Top 10 (2021)

SRS SEC-16 asks for an OWASP Top 10 review before go-live. Claude wrote this review on Mon Nov 30,
2026, from the repository as it is on `dev` (after #166). It reads the code and the settings. It
is not a penetration test. The other SEC-16 checks are done at the release: the Supabase
Security Advisor shows no warnings, and a read with only the anon key from outside the app
returns nothing (README, release step 9).

How the app is built, which most answers rest on: the browser is never trusted. The Supabase
URL and anon key are public by design. Every read goes through Row Level Security, and every
change goes through a database function that checks the caller, the role, the active flag and
the input (SRS 6.3, NFR-04).

**Result:** no high-risk finding. Four low ones (L1 to L4 at the end); none blocks the release.

## A01 Broken access control: covered

- Row Level Security is on for all 25 tables in `public`. Every policy requires an active
  profile with a valid role in the caller's branch (SEC-02). The pgTAP tests cover each table
  for anon, no profile, deactivated, signed out, each role and the Owner without 2-step
  (`supabase/tests`, run in CI on every pull request).
- All changes go through `security definer` functions in `private`, behind `security invoker`
  wrappers in `public`, each checking `auth.uid()`, the role (`private.is_owner()` needs the
  2-step `aal2` session) and the branch. Direct table writes are revoked: a staff `update` on
  `branches` is refused (test 410).
- Owner-only data (costs, profit, expected cash before a count, the audit log, the drawer
  report) is readable only by the Owner with 2-step. Expected cash stays hidden from staff
  until their blind count is saved (SHIFT-01, SHIFT-03).
- Roles change only through the `admin-users` Edge Function (AUTH-03), which checks the
  caller's JWT (`verify_jwt = true`) and role on the server.
- Staff edits, voids, returns, stock changes and attendance fixes become approval requests that
  the Owner decides (APPR-01). The approval re-runs the same checks as a direct change.

## A02 Cryptographic failures: covered

- HTTPS only: HSTS for 2 years, and `upgrade-insecure-requests` in the CSP (SEC-12).
- Passwords are handled only by Supabase Auth. The offline unlock keeps a PBKDF2-SHA-256 hash
  (600,000 rounds, random salt), never the password. The hash is deleted on sign-out, when the
  server ends the session, and after 5 wrong offline tries (AUTH-05).
- Backups are encrypted with `age` to a public key; the private key never goes into GitHub
  (SYS-04, SEC-15). The first production backup was opened with the key on Nov 29.
- Secrets live only in Supabase and GitHub environment secrets; none are in the repository
  (SEC-10, SEC-11; secret scanning is on).

## A03 Injection: covered

- The app sends no SQL text. It calls PostgREST with filters and `rpc` with typed arguments.
  The database functions use parameters, `set search_path = ''`, and `format(... %L ...)` only
  in tests.
- No `dangerouslySetInnerHTML`, `eval` or `new Function` in the app. React escapes all text.
- CSV exports start formula-like text with an apostrophe, keep digit-only SKUs as text, and
  write UTF-8 with a BOM (PROD-06, `catalog/export.ts`), so a product name can't run as an
  Excel formula.
- The CSP allows scripts only from the app itself and Cloudflare Turnstile, with no inline
  scripts (`script-src 'self' https://challenges.cloudflare.com`).

## A04 Insecure design: covered

- Money is worked out on the server again for every sale (complete_sale): prices, presets,
  deals, rounding and VAT. Differences from the device are kept and flagged for the Owner,
  never trusted silently (POS-14, SHIFT-04).
- Sales and stock movements are append-only. Corrections are new records (NFR-05).
- Offline sales and clock taps wait in a device outbox. An item the server refuses is kept as
  "needs attention" and reported to the Owner's audit log, never dropped (NFR-02).
- Staff can't type a discount (POS-03); voids and returns need the Owner (POS-10).
- The parts built early stay behind Owner switches that are off (`private.feature_on`), so code
  that isn't in use can't be reached from the server either.

## A05 Security misconfiguration: covered

- Sign-up is off (`enable_signup = false`), and so are anonymous sign-ins. Accounts are created
  only by the Owner through the Edge Function (SEC-01).
- Only the `public` schema is exposed through the API, and GraphQL isn't used (SEC-07).
- Response headers: CSP, HSTS, `X-Frame-Options: DENY`, `frame-ancestors 'none'`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, a tight
  `Permissions-Policy`, and COOP `same-origin` (`apps/web/public/_headers`, tested in
  `hosting.test.ts`).
- No debug, test or seed routes in production builds; `seed.sql` is local only (SEC-11).

## A06 Vulnerable and outdated components: partly covered (L1)

- `npm audit --omit=dev --audit-level=high` runs in CI on every pull request, and Dependabot is
  on.
- **L1:** Dependabot security alert #9 is open. By the owner's earlier decision it is left
  as is unless he asks (CLAUDE.local.md). Five Dependabot pull requests (#116 to #120) wait for
  their dates in STATUS.md. Nothing high or critical is reported for the production
  dependencies.

## A07 Identification and authentication failures: covered, with one limit (L2)

- Staff passwords are at least 10 characters and are checked against Have I Been Pwned's
  k-anonymity range API (only 5 characters of the SHA-1 hash leave the device) (SEC-05).
- The Owner needs TOTP 2-step; Owner-only data needs the `aal2` session (SEC-05).
- Sign-in and password reset have Cloudflare Turnstile, and Supabase Auth limits repeated tries
  (`[auth.rate_limit]`) (SEC-06). Wrong email and wrong password get the same message, so
  accounts can't be guessed.
- The app locks after 15 minutes idle and asks for the password (AUTH-05). The Owner can sign
  a user out everywhere (AUTH-04, SEC-13), and deactivation ends access at once (SEC-04).
- **L2:** failed sign-ins are not shown to the Owner. On the Free plan they are only in
  Supabase's own logs, which the app can't read. By the owner's decision of Nov 29, 2026, the
  developer looks at those logs every week (GO-LIVE, "After go-live").

## A08 Software and data integrity failures: covered

- Production deploys run only from a `v*` tag on `main`, with a required reviewer (the owner)
  in GitHub's production environment. `main` is protected: a pull request and passing CI are
  required (SEC-11).
- Scripts load only from the app's own origin and Turnstile (CSP). The service worker serves
  only the app's own built, content-hashed files.
- Database changes ship only as migrations in the repository, applied by the deploy workflow.

## A09 Security logging and monitoring failures: covered, with limits (L2)

- The audit log records sign-ins, user and role changes, price changes, approval requests and
  decisions, voids, returns, stock adjustments, drawer events, feature switches and refused
  offline items, each with the user, device tag and time (SYS-03, NFR-06).
- The Owner's "Needs a look" card shows role changes, an Owner's new device, and 3 or more void
  or return requests by one person in a day (SEC-14, #159).
- Backups have a heartbeat email once `GO_LIVE` is on (SYS-04).
- The limits are failed sign-ins (L2), and app errors and usage spikes, which stay with the
  developer's checks.

## A10 Server-side request forgery: not applicable

- The app has no server code that fetches a URL given by a user. The one Edge Function
  (`admin-users`) calls only the Supabase Auth admin API with fixed endpoints.

## Low findings

| #   | Finding                                                                                                                                                                                                                                                                                                                            | When                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| L1  | Dependabot alert #9 stays open by the owner's earlier decision; #116 to #120 wait for their dates.                                                                                                                                                                                                                                 | As planned in STATUS.md                 |
| L2  | Failed sign-ins aren't shown to the Owner (Free plan); covered by the developer's weekly log check.                                                                                                                                                                                                                                | Decided Nov 29                          |
| L3  | Sign-out clears the session, the offline product list and the offline-unlock hash, but keeps a few device-only notes: the store's checkout settings (store details, GCash/Maya account labels and numbers, presets and deals), the used-reference list and the last attendance day. They are the store's own data, not a person's. | Fixed before go-live (the owner, Dec 3) |
| L4  | The CSP allows any `*.supabase.co` project (one build serves staging and production). It could name the one project per build.                                                                                                                                                                                                     | After go-live                           |
