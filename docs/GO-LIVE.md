# Go-live checklist

The steps to take the app from staging to the store, in order. No secrets, links to private
projects or passwords belong in this file (the repository is public). Where the project stands
today is in [STATUS.md](STATUS.md).

## Dates (the owner's new dates of Dec 3, 2026)

| When                      | What                                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Thu Dec 3                 | Claude updates the feature checklist; the sign-out fix (security review L3) goes to the owner for his OK by Fri Dec 4                         |
| Until Sun Dec 6           | The design session finishes Round 3 (the product History pop-up first)                                                                        |
| **Sat Dec 5 - Sun Dec 6** | **The demo to the store owner on staging** ([DEMO-CHECKLIST.md](DEMO-CHECKLIST.md))                                                           |
| **Sat Dec 5**             | **Merge freeze:** after this, `dev` takes only the sign-out fix and fixes for bugs found in testing                                           |
| Sun Dec 6                 | Claude sends the owner the restore rehearsal, release and production setup steps, in order                                                    |
| Mon Dec 7                 | The owner's full test on staging (the "Built, not tested yet" items, #132 checks 5-7, Round 3)                                                |
| **Tue Dec 8**             | Restore rehearsal on staging, then the release (`dev` to `main`, the owner only)                                                              |
| Tue Dec 8 - Wed Dec 9     | Production setup, with the location check at the shop                                                                                         |
| **Thu Dec 10**            | The store starts using the app, beside its current way: Thu Dec 10 - Wed Dec 16 both run and are compared every day (cash, stock, attendance) |
| **Thu Dec 17**            | If every day matched, the old way stops (confirmed at the demo, Dec 6); if not, the week repeats after a fix                                  |

If something slips, each later date moves by the same number of days; the trial always runs a
full week before the switch.

Earlier dates: Nov 27 plan (release Thu Dec 10, trial Mon Dec 14, switch Mon Dec 21 or Jan 4),
replaced on Dec 3; before that, demo Dec 1-2, release Thu Dec 3, trial Mon Dec 7, switch Mon
Dec 14.

## Before the release (staging)

- [x] The D-H attendance fixes merged (#115).
- [x] The offline indicator fix merged (#122, Nov 24, after step 11 test part E).
- [ ] Every step up to step 11 tested on staging, and the step 11 test's fixes merged.
- [ ] Restore rehearsal done on staging (see [RESTORE.md](RESTORE.md), "Restore rehearsal on
      staging"), when the owner says so, after the step 11 test. It goes back only to a backup
      taken minutes before, so only the rehearsal's own test change is undone.
- [ ] Dependabot: #100 (jsdom, tests only) merged from Nov 27, after the step 11 fixes; the others wait until after the
      release (dates in [STATUS.md](STATUS.md)); #120, the Supabase CLI 3, waits until backup
      and deploy are tested with it.
- [ ] Release notes up to date ([RELEASE-NOTES.md](RELEASE-NOTES.md), v1.4.0).
- [ ] Production sign-in settings checked: sign-ups off, confirm email on, password minimum 10,
      authenticator codes (TOTP) on, CAPTCHA on, sign-in rate limits lowered (README, "First-time
      setup of a real project").
- [ ] GitHub: the `production` environment requires approval; `backup-production` is filled in.
- [ ] Product sheet ready (about 100 rows): name, SKU, category, unit, selling price, cost,
      opening stock, reorder level.
- [ ] Staff list ready: name, email, role (Sales or Special Sales), 2 to 6 letter code, usual
      rest day.
- [ ] Store details ready: name, address, contact, TIN, receipt footer, VAT yes/no, GCash and
      Maya accounts (label and number), the discounts and deals the store runs.
- [ ] Senior citizen / PWD discounts and VAT checked with the store's accountant (SRS 8, open
      questions).

## Release

1. [ ] When the owner says the checks passed, Claude cuts `release/v1.4.0` from `dev` (the
       owner's decision of Dec 7, 2026; trial-week fixes then go into both it and `dev`) and
       opens the release pull request from `release/v1.4.0` to `main` (title like "Release v1.4.0:
       steps 7-11"), with the v1.4.0 section of [RELEASE-NOTES.md](RELEASE-NOTES.md). Claude
       never merges it.
2. [ ] The owner merges it once CI is green. Cloudflare Pages publishes `main` at once.
3. [ ] Right away, the owner creates the tag on `main`: GitHub > Releases > Draft a new release > tag `v1.4.0`, target `main` > Publish.
4. [ ] The owner approves the production deploy: GitHub > Actions > Deploy (the tag's run) >
       Review deployments > production > Approve. It applies the database migrations.
5. [ ] Check https://pos-duz.pages.dev: sign in as the Owner, open Settings and Sell.

Steps 3 and 4 follow step 2 straight away, so the new screens never run long against the old
database (README, "Release order").

## Production setup (in this order)

Done on the Owner's **phone** (the store owner does the Owner work on a phone, the demo of
Dec 6, 2026), in the installed app (the app is made for phones only since the
owner's decision of Nov 29, 2026; a laptop shows the same phone layout and also works).

1. [ ] The store owner's Owner account. Production already has an Owner (the owner's own,
       from v1.3.0): he signs in as that Owner and adds the store owner in Settings > Users
       with the role Owner (the owner's answer of Dec 6, 2026). He keeps his own Owner account
       through the first week and decides after Dec 17. On the store owner's phone, set up the
       authenticator on the same phone with "Copy key" (paste it into the authenticator app) or
       "Open authenticator app on this device"; no QR scan is needed. Sign out and sign in once
       with the 6-digit code before going on.
2. [ ] Settings > Store: details, VAT, cash rounding, return window, GCash/Maya accounts,
       discounts and deals.
3. [ ] Settings > Attendance, **before the first clock-in on Thu Dec 10** (each day keeps the
       settings it was worked out with, ATT-09): latest time in **6:00 AM**, earliest time out
       **6:00 PM**, grace **15** minutes (the store owner's answers, Dec 6, 2026); afternoon
       start **1:00 PM**, afternoon half day if in at or after **12:00 PM**, morning half
       day if out before **3:00 PM** (the owner's answer of Dec 6, 2026, option A); late deduction **None** until the accountant answers (staging uses
       a flat ₱50 for tests only); no overtime pay (payroll comes later).
4. [ ] **Store location, set from a phone standing inside the store** with GPS on (Settings >
       Store, "Use my current location"). A laptop's location comes from Wi-Fi and can be far
       off. Radius 100 m unless the store needs more.
   - [ ] **Location check at the shop** (moved here from step 11 test part F, Nov 27, 2026;
         split by the owner on Dec 6, 2026): any time Dec 8-9, a clock-in from **200 m or more
         away** is refused ("You're N m from the store..."), and nothing is recorded. The
         **inside** check is the first real clock-in on Thu Dec 10 (no "Location not verified"
         flag on Attendance > Today), never a test day before: absent days count from each
         person's own first clock-in (ATT-14). If that first clock-in is refused while inside,
         the Owner sets the location again from inside (step 4) and the person retries; the
         Owner can also fix the day's time in.
5. [ ] Staff accounts (each gets a one-time link to set a password), and their usual rest days.
6. [ ] Products (with photos taken on the phone), then the opening stock as a stock-in with
       costs. Download the products CSV once and check it opens from the phone's Downloads.
7. [ ] **Each staff phone:** open the app, add it to the home screen, sign in, and on their first
       real clock-in (Thu Dec 10, not before: ATT-14) allow location **"Precise"** and **"Allow
       always / forever"** in the browser (Brave or Chrome asks once). Without precise location,
       clock-ins are flagged "location not verified". No test clock-in before Thu Dec 10.
8. [ ] A fresh manual production backup, saved offline; then the repository variable `GO_LIVE`
       set to `true` (the "manual backup older than 7 days" email). Done earlier, before the
       release (the owner's yes of Nov 29, 2026): the first manual production backup and
       `BACKUP_ENABLED` = `true`, so the nightly production backup runs every night from
       Nov 29 and is checked green before the release.

## Trial week and switch

- [ ] One week running beside the store's current method, comparing stock, cash and
      attendance every day.
- [ ] Switch when the week matched.

## After go-live

Sale corrections, then the archive of old sales (by the end of January 2027), then build steps
12 to 15 (SRS 8).

**Every week (the developer):** the Supabase Auth sign-in logs of production, for repeated failed
sign-ins (SEC-14: they are not on the Owner's "Needs a look" card, the owner's decision of Nov 29,
2026), with the backup and heartbeat checks.
