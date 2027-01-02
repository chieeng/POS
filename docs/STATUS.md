# Where the project stands

The current state, so a new Claude session (or a new developer) can carry on without the chat
history. **Update this file in every PR that changes the state** (a step done, a decision
made, a date moved). Confirm it against `git log origin/dev` and `gh pr list` before acting:
those win when they disagree with this file.

Last updated: Dec 12, 2026.

## Who does what

- **The owner** (of this repository) decides, merges into `main`, creates release tags and
  approves production deploys. They test each step on staging with a separate reviewer,
  who can't see the repository or the chat (see the hand-off rules in CLAUDE.md).
- **The store owner** runs the store and uses the app as the Admin role (called "Owner" until Dec 30, 2026). The owner demos the
  app to them; dates after the demo may move.
- **Claude** builds in small pull requests into `dev` and, since Nov 23, 2026, merges its own
  and Dependabot's into `dev` (CLAUDE.md, "Autonomous mode"). Never `main`, tags or releases.
- **The hand-off chat** is the owner's reviewer and guide; the Tester session was retired on
  Dec 3, 2026 (the owner runs the checks himself).
- **Phone only** (the owner's decision of Nov 29, 2026; SRS 7.2): no native or APK app; every
  screen is made and tested for a phone, and a laptop shows the same layout, centred. The design
  session builds the change.

## Places

| What                  | Where                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------ |
| Repository            | `chieeng/POS` (public). `dev` = staging, `main` = production                               |
| Staging               | https://dev.pos-duz.pages.dev (Supabase project `pos-staging`)                             |
| Production            | https://pos-duz.pages.dev (Supabase project `pos-prod`), at v1.5.0                         |
| Requirements          | [SRS.md](SRS.md) (WHAT the app does)                                                       |
| Go-live checklist     | [GO-LIVE.md](GO-LIVE.md)                                                                   |
| Release notes         | [RELEASE-NOTES.md](RELEASE-NOTES.md) (v1.6.0 is next)                                      |
| Demo checklist        | [DEMO-CHECKLIST.md](DEMO-CHECKLIST.md) (the store owner, Sat Dec 5 - Sun Dec 6)            |
| Feature checklist     | [FEATURE-CHECKLIST.md](FEATURE-CHECKLIST.md) (every SRS requirement against what is built) |
| Plan after go-live    | [PLAN-AFTER-GO-LIVE.md](PLAN-AFTER-GO-LIVE.md) (with the owner's open questions)           |
| Backups, restore      | [RESTORE.md](RESTORE.md)                                                                   |
| Polish list           | [POLISH.md](POLISH.md) (build step 15)                                                     |
| Design (HOW it looks) | The approved canvas; its link is only in the private CLAUDE.local.md                       |

## Build steps (SRS 8, "Build order")

| Step | What                                                               | State                                                         |
| ---- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| 1-4  | Settings, catalog, approvals, stock-in                             | Done, in production (v1.3.0)                                  |
| 5    | Product photos, CSV export                                         | Done, in production (v1.3.0)                                  |
| 6    | Push notifications                                                 | Dropped (Oct 31, 2026)                                        |
| 7    | Installable app, offline product list                              | Done on staging, not released                                 |
| 8    | Cash drawer (blind count, auto-close, overnight count)             | Done on staging, not released                                 |
| 9    | Checkout, offline outbox, payments, slip, discounts, package deals | Done on staging, not released                                 |
| 10   | Voids, returns, refunds, damaged items, drawer report lines        | Done and tested on staging                                    |
| 11   | Attendance (#108-#113, #115, #124-#125; #110 drawer report fix)    | Tested Nov 27 (A-F pass); fixes pull request and re-test next |
| -    | New look "price card and peso note" (#92 and fixes)                | Done on staging                                               |
| 12   | Customer credit (utang)                                            | After go-live                                                 |
| 13   | Owner dashboard and reports                                        | After go-live                                                 |
| 14   | Payroll (computed pay, overtime pay)                               | After go-live                                                 |
| 15   | Polish: held sales, physical count, CSV import, the POLISH.md list | After go-live                                                 |

Also after go-live, before step 12: **sale corrections** and the **archive of old sales**
(SRS 7.1; the archive by the end of January 2027), both the owner's decision of Nov 19, 2026.

## Open pull requests (Dec 14, 2026)

| PR      | What                                                   | When to merge                                                        |
| ------- | ------------------------------------------------------ | -------------------------------------------------------------------- |
| #205    | Live updates missed after a 2-step sign-in             | On the owner's OK, before the release                                |
| #206    | A waiting cash return shows the cash really given back | On the owner's OK, before the release                                |
| this PR | Attendance role, part A3: the Admin's screens          | After Hand-off has tested it and the owner has seen the real screens |
| #256    | Utang wording: what the store owes                     | When green and tested                                                |
| #119    | Dependabot: @hookform/resolvers 7.0.7 (the forms)      | After the switch, then check sign-in and settings forms              |
| #200    | Dependabot: dev-tooling group (tests and lint only)    | After the release                                                    |
| #118    | Dependabot: @testing-library/jest-dom 8 (tests only)   | After the release                                                    |
| #116    | Dependabot: runtime group (supabase-js, router, icons) | After the switch                                                     |
| #120    | Dependabot: Supabase CLI 3.2.0                         | HOLD until backup and deploy are tested with it                      |

**Design polish round (Dec 19, 2026), look and wording only:** #211 drawer report, #212 Reports,
#213 whole names, #215 stock-in pages and #216 small fixes go into `dev`. #217 (payroll) waits for
#202, and #218 (held sales, physical count) for #214. None is merged before the restore rehearsal
has passed and the owner has approved the pages that show money.

The Dependabot ones change the same lock file: one at a time, green before the next; the
others may need a rebase. #99 and #101 were closed by Dependabot (replaced by #119 and #120).

**Build everything now (the owner's decision of Nov 29, confirmed Dec 3, 2026; it replaces the
release freeze):** the after-go-live parts are built now, each behind its own Owner switch that
stays OFF (Settings > Features), and merged into `dev` with the owner's OK, so they ship with
v1.4.0 switched off (CLAUDE.md, "Autonomous mode"). Order: a person's own clock-in time (#169),
held sales, reports, physical count, sale corrections, utang, payroll. The design's Round 3 is part of the release too (the owner,
Nov 27).

**Release first, features after (the owner's decision of Dec 7, 2026; it replaces the paragraph
above for v1.4.0):** when the owner says the sign-in checks of #193 passed, Claude cuts
`release/v1.4.0` from `dev` and the release PR goes from it to `main`. No feature PR merges into
`dev` before the cut. After it, the switched-off parts merge into `dev` (staging) with the
owner's OK and reach the store in a later release he picks (after the switch). Trial-week fixes go
into both `release/v1.4.0` and `dev`. Order: payroll (#194, #195, #197, #199, then part 5), held
sales, physical count, sale corrections, utang. The owner's answers on sale corrections (C1 to
C5), utang (U1 to U6), held sales and the physical count are in SRS POS-05, POS-11, INV-07,
CRED-02 and CRED-03; wages marked paid are a record only, never taken from the drawer (PAY-07); finalizing a pay run is blocked while something must be fixed (PAY-06),
and the physical count is blind (INV-07).

**Round 3 done (the design session, Dec 6, 2026):** every page has its Round 3 look, all merged
into `dev` and on staging: navigation (#137), Sell, cart, Pay and slip (#141), the cash drawer
(#142), the slip's Deals and Discount lines (#143), attendance (#145, #147), the History pop-up
(#174, #176), Products (#179, #180), Approvals and My requests (#182), Settings (#183), the Owner
home (#184) and sign-in (#185). **Phone only** (the owner, Nov 29, 2026; SRS 7.2): one phone
layout everywhere, centred on a laptop. The board's "No time out" row on the
Owner home was left out (it needs new data): after the release
([PLAN-AFTER-GO-LIVE.md](PLAN-AFTER-GO-LIVE.md)).

**Feature PRs brought up to today's `dev` (Dec 22-23, 2026), each switched OFF:** held sales
(#210), physical count (#214), sale corrections (#219), utang (#220), payroll part 1 (#194) and
utang money given back (#243, Ritchie's decisions of Dec 23, SRS CRED-03), payroll part 2, the
pay run (#195), part 3, finalize and reopen (#197), and part 4, mark paid and payslips (#199), are
merged, and so is payroll part 5, pay history and CSV, with the fixes from the payroll review of
Dec 19 (#202, migration `20261219000900`). #256 fixes the utang wording from the #243 test: no "left
of the limit" while the store owes, and voids and returns say when the store ends up owing.

## Step 11: the owner's answers of Nov 23, 2026 (built in #115)

The owner accepted every recommendation. These are in SRS ATT-01, ATT-11, ATT-12 and ATT-14,
and D to H were built in #115:

- **D.** A clock tap saved offline more than 24 hours earlier is refused (it would land on the
  wrong day). The phone keeps it as "needs attention", the Owner sees it in the audit log, and
  the day is fixed by a fix request.
- **E.** A fix (request, approval or the Owner's direct fix) with a time that hasn't happened
  yet is refused.
- **F.** A person marked Absent or Rest day today can still clock in: the time in replaces the
  mark, and the audit log keeps the mark.
- **G.** A time out with no time in that day closes yesterday's day only before 4:00 AM (as
  built in #112).
- **H.** After midnight the clock shows Clock in, not Clock out; a forgotten time out is fixed
  by a fix request (the store closes at 6:00 PM).
- **I.** Kept as built in #113: no "Absent" before attendance began or for an inactive account;
  today's usual rest day also applies to past days; computed pay waits for payroll (step 14).

Days already recorded are not recalculated by these fixes. Production has no attendance data
yet.

## Next, in order

**Approved on Jan 1, 2027, built one part at a time:** (A) the Attendance role and a second store
(SRS AUTH-07, ATT-17, PAY-10): A1 database (#281, #282) and A2 staff screens (#283) merged,
A3 Admin screens (#284) merged; then (B) a Google Sheet copy of the store's data, filled by the app:
B1 database (#285) merged, B2 server function (#286) merged (SRS SYS-05; it sleeps until the steps in
[GOOGLE-SHEET.md](GOOGLE-SHEET.md) are done), B3 the Settings row (#287) merged.
It works with the real Google on staging since Jan 1, 2027. Column widths and
headings (#288) merged. "Google Sheet stopped" on the Dashboard (#289) merged. Everything the
CSV downloads hold is in the sheet too, with costs, pay and customer details only in the private file
(#290) merged. Now (this PR): in the long lists each month folds open and closed under one line with
its totals (the owner's decision of Jan 2, 2027); after the merge staging needs two new TEST files. Each part waits for a test, and the screens for the owner to see them.

**v1.4.0 is released (Dec 22, 2026)** and the production Owner exists. The owner's after-release
queue, one small PR at a time, each tested by Hand-off before merging: (1) Settings > Features
asks once more when the store's row comes back empty (this PR); (2) the password lock shows at
once when the server can't be reached, and the sign-in renews in the background; (3) Adjust
stock: direction first, only the reasons that fit, also refused by the server (requests already
waiting stay approvable as asked); (4) Adjust stock opens as a bottom sheet.

**Round 3 approved (the owner, Nov 27, 2026):** #127, #130 and #129 are merged and on staging.
The design's Round 3 (a full UI update of every page) is built before the release, and the dates
move about one week. The owner confirmed the dates below on Nov 27, with the demo moved to right
after Round 3 ([GO-LIVE.md](GO-LIVE.md)). Staging keeps its test data; **no restore rehearsal
yet**.

**Dates moved, test first (the owner, Dec 10, 2026; [GO-LIVE.md](GO-LIVE.md)).** The sign-in
checks, the full test, the restore rehearsal and the release have not happened, and the store
did not start on Dec 10. **The store starts Thu Dec 17, 2026** (the owner, Dec 12); he confirmed
the other dates on Dec 13:

1. Done Dec 12: the owner's #193 sign-in checks (the speed in checks 1 and 2 wasn't measured yet).
2. Done Dec 12: `release/v1.4.0` is cut from `dev`. Until the rehearsal passed, `dev` takes only
   fixes for bugs found in testing, and docs; each also goes into `release/v1.4.0`, so staging
   runs exactly what will be released.
3. Done Dec 14: the owner's full test on staging passed, every amount matched. Still open: the
   sign-in seconds on the phone (#193 check 1). It found two bugs, fixed in #205 (live updates
   missed after a 2-step sign-in) and #206 (a waiting cash return showed the unrounded amount);
   both wait for his merge OK, for `dev` and `release/v1.4.0`.
4. Mon Dec 14: the restore rehearsal on staging ([RESTORE.md](RESTORE.md)). After it
   passed, and only on the owner's merge OK, payroll (#194, #195, #197, #199, #202) merges into
   `dev`, so he can test it on staging before Thursday. Payroll is not in v1.4.0, and the
   release and the store setup go first if time is short.
5. Tue Dec 15: the release ([GO-LIVE.md](GO-LIVE.md), "Release"): Claude opens the
   pull request from `release/v1.4.0` to `main`; the owner merges, tags and approves.
6. Dec 15 - 16: production setup, with the location check at the shop.
7. **Thu Dec 17: the store start day.** One full week beside the store's current way (the Phase 2
   gate in SRS 8), compared every day (cash, stock, attendance).
8. Thu Dec 24: the switch, if every day matched. If not, the week repeats after a fix.
9. After go-live: the switched-off parts, the Sale detail Deals/Discount lines, the archive of
   old sales (by the end of January 2027), then the rest.

## Answered: Q-ATT-1 (Nov 25, 2026)

"Absent · no time in" counts from each person's own first clock-in, not from the store's
first record; an Owner's mark shows on its day but never moves anyone's start (SRS ATT-14).
Built in #132 (merged Nov 27).

## The store-owner demo (Sat Dec 5 - Sun Dec 6): the answers

Given by the owner on Dec 6, 2026:

- **Shift:** latest time in 6:00 AM, earliest time out 6:00 PM, grace 15 minutes. Setting
  values entered at production setup, not code ([GO-LIVE.md](GO-LIVE.md)).
- **Late deduction:** None in production. **Overtime:** a setting only, none in production.
- **The store owner does the Owner work on a phone.**
- **First week:** one week beside the old way; the old way stops if every day matched.
  Confirmed. The dates given then moved: the start is now Thu Dec 17 (see "Next, in order").
- **The accountant:** unofficial slips are OK. Senior/PWD discounts, VAT (stays off) and flat
  late deductions are still open.
- **Still open:** work on a rest day; who approves when the Owner is away (the owner specifies it
  after the UI work; nothing is built now); items sold in two units; paper sales entered later.

The questions as they were asked:

- The switch: after the first week beside the current way matched (the owner, Dec 3).
- Does the store owner do the Owner work on a phone or a laptop (the app is phone only since
  Nov 29, 2026; a laptop shows the phone layout).
- Shift times and the late rule (latest time in, grace, late deduction: none, minutes or flat).
- Who approves requests when the Owner can't be reached.
- Payroll: P1 overtime pay (paid or not, at what rate), P7 overtime only on a whole day
  (recommended) and P8 work on a rest day (late or extra work; the owner's #145 test); daily rates; holiday pay ([PLAN-AFTER-GO-LIVE.md](PLAN-AFTER-GO-LIVE.md), step 14).
- Items sold in two units (per piece and per pack): two products for now.
- Utang terms U1 to U6 ([PLAN-AFTER-GO-LIVE.md](PLAN-AFTER-GO-LIVE.md), step 12).
- With the accountant: Senior citizen and PWD discounts, VAT, and whether unofficial slips are
  enough.

## Other open items

- **SEC-14 "Needs a look"** (the owner's yes of Nov 29, 2026): a card on the Owner home from the
  last 7 days (role changes, an Owner's new device, 3+ void or return requests by one person in a
  day). Failed sign-ins stay off the card (the owner, Nov 29): the developer looks at the Supabase
  sign-in logs in the weekly checks.
- **Money-flow tests** (the owner's request of Nov 29, 2026): `supabase/tests/390_money_flows.sql`
  and `apps/web/src/features/sales/moneyFlows.test.ts` replay the hand-tested money checks
  (cart with a deal, a preset and cash rounding; the blind count with expected and short; an
  offline sale joining a drawer; late deductions) in CI on every pull request.
- **Fixes from the owner's #145 test (Nov 29, 2026), #146 (re-test passed):** the product
  list, categories and checkout settings are saved on the device when the app opens, so a phone
  that clocks in offline can still sell (NFR-02); attendance Summary and the person card count
  late minutes of closed days only and show those of open days apart (P6, SRS PAY-02).
  Production's late deduction starts at None until the accountant answers ([GO-LIVE.md](GO-LIVE.md)).
- **Offline clock location (the owner's yes of Nov 29, 2026):** offline, a clock tap waits up to
  30 s for the location and accepts a reading from the last minute (SRS ATT-05); online stays
  10 s. Re-test, then check C (the sync count with an offline clock-in and sale) on a morning
  before a test user clocks in.

- **Production backups on before the release** (the owner's yes of Nov 29, 2026): the first
  manual production backup ran Nov 29 and `BACKUP_ENABLED` is `true`, so the nightly
  production backup runs every night; check its runs are green before the release. The owner
  saves the manual file offline and checks the backup key opens it. The restore rehearsal
  also opens the latest nightly production file ([RESTORE.md](RESTORE.md), step 7).
  `GO_LIVE` stays off until production setup.

- **Design copy before Dec 14, 2026**, when standalone Claude Design closes: done Nov 27 (the
  canvas boards and all 17 old Organic files with their design system), in the git-ignored
  `.design-local/`.
- **Before go-live, for the owner:** Senior citizen and PWD discounts, and VAT, with the store's
  accountant (SRS 8, open questions). The store's product list (about 100 products) is entered
  by hand.
- **Known and left as is:** the auto-close audit line says "was never counted" even after a
  reopen (on the polish list).
