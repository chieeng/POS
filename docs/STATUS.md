# Where the project stands

The current state, so a new Claude session (or a new developer) can carry on without the chat
history. **Update this file in every PR that changes the state** (a step done, a decision
made, a date moved). Confirm it against `git log origin/dev` and `gh pr list` before acting:
those win when they disagree with this file.

Last updated: Nov 29, 2026.

## Who does what

- **The owner** (of this repository) decides, merges into `main`, creates release tags and
  approves production deploys. They test each step on staging with a separate reviewer,
  who can't see the repository or the chat (see the hand-off rules in CLAUDE.md).
- **The store owner** runs the store and uses the app as the Owner role. The owner demos the
  app to them; dates after the demo may move.
- **Claude** builds in small pull requests into `dev` and, since Nov 23, 2026, merges its own
  and Dependabot's into `dev` (CLAUDE.md, "Autonomous mode"). Never `main`, tags or releases.
- **The Tester session** (since Nov 29, 2026) runs Claude's "FOR TESTER" blocks on staging in a
  browser and reports pass or fail; the **hand-off chat** is the owner's reviewer (CLAUDE.md,
  "Two labelled blocks").
- **Phone only** (the owner's decision of Nov 29, 2026; SRS 7.2): no native or APK app; every
  screen is made and tested for a phone, and a laptop shows the same layout, centred. The design
  session builds the change.

## Places

| What                  | Where                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------ |
| Repository            | `chieeng/POS` (public). `dev` = staging, `main` = production                               |
| Staging               | https://dev.pos-duz.pages.dev (Supabase project `pos-staging`)                             |
| Production            | https://pos-duz.pages.dev (Supabase project `pos-prod`), at v1.3.0 (steps 0-5)             |
| Requirements          | [SRS.md](SRS.md) (WHAT the app does)                                                       |
| Go-live checklist     | [GO-LIVE.md](GO-LIVE.md)                                                                   |
| Release notes         | [RELEASE-NOTES.md](RELEASE-NOTES.md) (v1.4.0, release Thu Dec 10)                          |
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

## Open pull requests (Nov 23, 2026)

| PR   | What                                                   | When to merge                                                    |
| ---- | ------------------------------------------------------ | ---------------------------------------------------------------- |
| #119 | Dependabot: @hookform/resolvers 7.0.7 (the forms)      | After the switch (Dec 21), then check sign-in and settings forms |
| #117 | Dependabot: dev-tooling group (tests and lint only)    | After the release (Dec 10)                                       |
| #118 | Dependabot: @testing-library/jest-dom 8 (tests only)   | After the release (Dec 10)                                       |
| #116 | Dependabot: runtime group (supabase-js, router, icons) | After the switch (Dec 21)                                        |
| #120 | Dependabot: Supabase CLI 3.2.0                         | HOLD until backup and deploy are tested with it                  |

The Dependabot ones change the same lock file: one at a time, green before the next; the
others may need a rebase. #99 and #101 were closed by Dependabot (replaced by #119 and #120).

**Build everything now (the owner's decision of Nov 29, confirmed Dec 3, 2026; it replaces the
release freeze):** the after-go-live parts are built now, each behind its own Owner switch that
stays OFF (Settings > Features), and merged into `dev` with the owner's OK, so they ship with
v1.4.0 switched off (CLAUDE.md, "Autonomous mode"). Order: a person's own clock-in time (#169),
held sales, reports, physical count, sale corrections, utang, payroll. A part not ready by Mon
Dec 7 waits for the owner's call. The design's Round 3 is part of the release too (the owner,
Nov 27).

The design session's Round 3 pull requests (every page: navigation, then Sell, cart, Pay and
slip, then the cash drawer, attendance and the rest) go in before the release, at most 2 open at
a time; the owner tests the Owner screens. The design session says "Round 3 done" when all are
merged. Merged so far: navigation (#137), Sell, cart, Pay and slip (#141), the cash drawer
(#142), the slip's Deals and Discount lines (#143), attendance (#145) and its test fixes (#147). Open: the Tester's
Sell and drawer fixes (#152, waits for the owner: it shows money). **Phone only (the owner, Nov 29,
2026; SRS 7.2):** one phone layout everywhere, centred on a laptop or tablet (this pull request);
the rest of Round 3 is drawn and tested for phones only, and the Owner's wide tables become
phone lists. Next: Sales history, Products and the History pop-up, Approvals, Dashboard and
Settings, sign-in and shared states.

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

**Round 3 approved (the owner, Nov 27, 2026):** #127, #130 and #129 are merged and on staging.
The design's Round 3 (a full UI update of every page) is built before the release, and the dates
move about one week. The owner confirmed the dates below on Nov 27, with the demo moved to right
after Round 3 ([GO-LIVE.md](GO-LIVE.md)). Staging keeps its test data; **no restore rehearsal
yet**.

1. **Round 3, Sat Nov 28 - Wed Dec 2 (the owner, Nov 29):** the design session's small pull requests; the owner
   tests the Owner screens; the design session says "Round 3 done". The product History pop-up
   (the owner's request of Nov 27; SRS PROD-05, INV-06) is part of it: Claude's read-only data
   pull request first (receipt numbers, damaged rows, adjustment reasons, a date filter on price
   history; merged in #139), then the design session's Products pull request draws the pop-up
   on it. The drawer opening count (the owner's decisions of Nov 27; SRS SHIFT-01) is part of
   it too: Claude's pull request makes the opening a blind count by denomination, from empty,
   compared with the last count only after it is entered; then the design session's drawer pull
   request builds the new look on it.
2. **Thu Dec 3: feature checklist.** Draft of Nov 29 in [FEATURE-CHECKLIST.md](FEATURE-CHECKLIST.md),
   updated on Dec 3. After "Round 3 done", Claude gives the owner every SRS
   requirement against what is built: ID, short name, priority (Must / Should / Could), status
   (Built + tested by the owner / Built, not tested yet / Partly built / Not built / Moved to
   after go-live, with its step), and where to test it (screen and user). Then: the Must haves
   not fully done before go-live, the features in the app that are not in the SRS, and the open
   questions for the store owner or the accountant.
3. **Sat Dec 5 - Sun Dec 6: the owner's demo to the store owner on staging**, right after
   "Round 3 done", so their answers and change requests have time before the release
   ([DEMO-CHECKLIST.md](DEMO-CHECKLIST.md): what to show and the questions below).
4. **Sat Dec 5 - Mon Dec 7:** the owner tests the checklist's "Built, not tested yet" items and
   the rest of the step 11 re-test of #132 (checks 5-7; 1-4 passed Nov 27), then writes
   "step 11 test finished".
5. **Mon Dec 7 - Tue Dec 8:** Claude records the store owner's answers (SRS, production setup,
   plan after go-live) and sorts their change requests: money, stock and daily work before the
   release, the rest after go-live.
6. **Wed Dec 9: restore rehearsal on staging** ([RESTORE.md](RESTORE.md)), never before step 4
   ("step 11 test finished") and after the demo: staging keeps the test data until then.
7. **Thu Dec 10: release** steps 7-11 and the new look ([GO-LIVE.md](GO-LIVE.md), "Release";
   notes in [RELEASE-NOTES.md](RELEASE-NOTES.md)). Claude opens the `dev` to `main` pull
   request; the owner merges, tags and approves.
8. **Dec 10 - 11: production setup** ([GO-LIVE.md](GO-LIVE.md)), with the location check at the
   shop.
9. **Trial week Mon Dec 14 - Sun Dec 20**, beside the store's current method.
10. **Switch Mon Dec 21, or Mon Jan 4, 2027:** the owner asks the store owner at the demo
    (Christmas week is busy). Dec 21 stays in the plan until then.
11. After go-live: sale corrections, the archive of old sales (by the end of January 2027), then
    steps 12 to 15.

## Answered: Q-ATT-1 (Nov 25, 2026)

"Absent · no time in" counts from each person's own first clock-in, not from the store's
first record; an Owner's mark shows on its day but never moves anyone's start (SRS ATT-14).
Built in #132 (merged Nov 27).

## Questions for the store-owner demo (Sat Dec 5 - Sun Dec 6)

The owner's script is [DEMO-CHECKLIST.md](DEMO-CHECKLIST.md). Their answers go into production
setup ([GO-LIVE.md](GO-LIVE.md)) or the plan after go-live:

- The switch date: Mon Dec 21 or Mon Jan 4, 2027.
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
  (Dec 9) also opens the latest nightly production file ([RESTORE.md](RESTORE.md), step 7).
  `GO_LIVE` stays off until production setup.

- **Design copy before Dec 14, 2026**, when standalone Claude Design closes: done Nov 27 (the
  canvas boards and all 17 old Organic files with their design system), in the git-ignored
  `.design-local/`.
- **Before go-live, for the owner:** Senior citizen and PWD discounts, and VAT, with the store's
  accountant (SRS 8, open questions). The store's product list (about 100 products) is entered
  by hand.
- **Known and left as is:** the auto-close audit line says "was never counted" even after a
  reopen (on the polish list).
