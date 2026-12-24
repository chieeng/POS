# Feature checklist: every SRS requirement against what is built

Draft of Sun Nov 29, 2026 (the owner asked for it before "Round 3 done"). Claude updates it on
Thu Dec 3, 2026. The owner tests every **Built, not tested** item in his full test, together with
the step 11 re-test; the dates of the test, the release and the store start are to be set
([GO-LIVE.md](GO-LIVE.md), the owner's decision of Dec 10, 2026). Updated Sun Dec 6, 2026: Round 3
done, and the store owner's answers from the demo.

**How to read it**

- **P** is the SRS priority: M = Must, S = Should, C = Could. The non-functional and security
  requirements (NFR, SEC) have no letter in the SRS; they are all treated as Must.
- **Status:** **Tested** = built and tested by the owner (on staging or in production);
  **Not tested** = built, not tested by the owner yet; **Partly** = part of it is built;
  **Not built**; **After go-live (step N)** = moved, with its build step. **Built, switched OFF** =
  in `dev` behind its switch (Settings > Features), checked by the hand-off chat on a local copy.
- **Where to test:** the screen and the user. Owner = the Owner account (2-step sign-in);
  Special = Test Special 5; Sales = Test Two. Every screen is tested on a phone first (the app
  is phone only since Nov 29, 2026).
- **Round 3** (the design session) redid the look of every screen: **done Dec 6, 2026**, all
  merged into `dev` and on staging. Behaviour marked Tested stays tested; the owner looks at the
  Round 3 screens in his full test (date to be set).

## 1. Accounts and sign-in (AUTH)

| ID      | Name                                       | P   | Status | Where to test                                                  |
| ------- | ------------------------------------------ | --- | ------ | -------------------------------------------------------------- |
| AUTH-01 | Sign in with email and password            | M   | Tested | Sign-in; every user                                            |
| AUTH-02 | Owner manages users and roles              | M   | Tested | Settings > Users; Owner                                        |
| AUTH-03 | Role changes only through the Owner        | M   | Tested | Settings > Users > a user; Owner (a staff user can't reach it) |
| AUTH-04 | Several devices; sign out everywhere       | M   | Tested | Settings > Users > a user > Sign out everywhere; Owner         |
| AUTH-05 | Idle lock, password to resume, offline too | S   | Tested | Any screen, wait the idle time; Sales (offline: Airplane mode) |

## 2. Products (PROD)

| ID      | Name                                         | P   | Status     | Where to test                                                                                            |
| ------- | -------------------------------------------- | --- | ---------- | -------------------------------------------------------------------------------------------------------- |
| PROD-01 | Product fields, units, decimals              | M   | Tested     | Products > Add product; Special                                                                          |
| PROD-02 | SKU typed by hand                            | M   | Tested     | Products > Add product; Special                                                                          |
| PROD-03 | Add products, categories, suppliers directly | M   | Tested     | Products, Categories, Suppliers; Special and Owner                                                       |
| PROD-04 | Edits by Special Sales go to approval        | M   | Tested     | Products > a product > Edit; Special, then Approvals; Owner                                              |
| PROD-05 | Price history (cost Owner only), date filter | M   | Not tested | Products > a product > History; Owner and Special. Data (#139) and the History pop-up (#174, #176) built |
| PROD-06 | Product list CSV                             | S   | Tested     | Products > Export CSV; Owner (phone check passed Nov 29)                                                 |
| PROD-07 | One photo per product                        | S   | Tested     | Products > a product > Photo; Special                                                                    |

## 3. Selling (POS)

| ID     | Name                                         | P   | Status                     | Where to test                                                                                  |
| ------ | -------------------------------------------- | --- | -------------------------- | ---------------------------------------------------------------------------------------------- |
| POS-01 | Find items by name, category, SKU            | M   | Tested                     | Sell; Sales                                                                                    |
| POS-02 | Change quantity, remove lines                | M   | Tested                     | Sell > cart; Sales                                                                             |
| POS-03 | Preset discounts and package deals only      | M   | Tested                     | Sell > cart > Discount / Apply deal; Sales. Presets and deals: Settings; Owner                 |
| POS-04 | Cash, GCash, Maya, split; cash rounding      | M   | Partly                     | Sell > Pay; Sales. Credit (utang) is step 12                                                   |
| POS-05 | Hold a sale and resume it                    | S   | Built, switched OFF (#210) | Sell > Hold ("Held sales" switch); every role                                                  |
| POS-06 | One-transaction sale                         | M   | Tested                     | Sell > Pay; Sales (stock and drawer move together)                                             |
| POS-07 | On-screen slip                               | M   | Tested                     | After Pay; Sales ("This is not an official receipt")                                           |
| POS-08 | Receipt numbers without a central counter    | M   | Tested                     | Slip and Sales history; Sales                                                                  |
| POS-09 | Warn below zero stock, allow, flag           | M   | Tested                     | Sell an item with 0 stock; Sales; flag on the drawer report; Owner                             |
| POS-10 | Void and return through approval             | M   | Tested                     | Sales history > a sale > Void / Return; Sales, then Approvals; Owner                           |
| POS-11 | Sale correction request                      | M   | Built, switched OFF (#219) | Sales > a sale > Correct this sale ("Sale corrections" switch); the Owner decides in Approvals |
| POS-12 | Corrected sale linked to the new one         | M   | Built, switched OFF (#219) | Sales > a corrected sale; Owner                                                                |
| POS-13 | Duplicate GCash/Maya reference check         | M   | Tested                     | Sell > Pay > GCash with a used reference; Sales                                                |
| POS-14 | Offline sale never refused for later changes | M   | Tested                     | Sell offline (Airplane mode), back online; Sales; flags on the drawer report; Owner            |

## 4. Cash drawer (SHIFT)

| ID       | Name                                         | P   | Status     | Where to test                                                                                                                                    |
| -------- | -------------------------------------------- | --- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| SHIFT-01 | Opening count: blind, by denomination, empty | M   | Not tested | Drawer > Open; Special. Changed in #140 (Nov 27): starts empty, the difference shows only after the count                                        |
| SHIFT-02 | Cash in and cash out with a reason           | M   | Tested     | Drawer > Cash in / Cash out; Sales                                                                                                               |
| SHIFT-03 | Closing blind count by denomination          | M   | Tested     | Drawer > Count; Special (expected, over or short only after the count)                                                                           |
| SHIFT-04 | Daily drawer report                          | M   | Partly     | Drawer > Report; Owner. Deals and Discount apart: built (#154 data, #156 screen), not tested yet; corrections and utang lines come after go-live |

## 5. Stock (INV)

| ID     | Name                                                                      | P   | Status                     | Where to test                                                                                            |
| ------ | ------------------------------------------------------------------------- | --- | -------------------------- | -------------------------------------------------------------------------------------------------------- |
| INV-01 | Every quantity change is a movement                                       | M   | Tested                     | Products > a product > History; Owner                                                                    |
| INV-02 | Stock-in                                                                  | M   | Tested                     | Stock-in > New; Special                                                                                  |
| INV-03 | New product during stock-in                                               | M   | Tested                     | Stock-in > New > Add product; Special                                                                    |
| INV-04 | Adjustments and stock-in corrections                                      | M   | Tested                     | Products > a product > Adjust; Special, then Approvals; Owner                                            |
| INV-05 | Low-stock list                                                            | M   | Tested                     | Owner home card and Products filter; Owner                                                               |
| INV-06 | Movement history with receipt numbers, reasons, damaged rows, date filter | M   | Not tested                 | Products > a product > History; Owner and Special. Data (#139) and the History pop-up (#174, #176) built |
| INV-07 | Physical count                                                            | S   | Built, switched OFF (#214) | Products > Physical count ("Physical count" switch); Owner and Special                                   |
| INV-08 | Weighted average cost on stock-in                                         | S   | Tested                     | Stock-in, then the products CSV (average cost); Owner                                                    |

## 6. Customer credit, utang (CRED)

| ID      | Name                         | P   | Status                           | Where to test                                                        |
| ------- | ---------------------------- | --- | -------------------------------- | -------------------------------------------------------------------- |
| CRED-01 | Credit customers             | M   | Built, switched OFF (#220)       | Customers ("Utang (credit)" switch); every role, limits by the Owner |
| CRED-02 | Credit sale and credit limit | M   | Built, switched OFF (#220)       | Sell > Pay > Utang; over the limit in Approvals                      |
| CRED-03 | Utang payments               | M   | Built, switched OFF (#220, #243) | Customers > a customer > Record a payment                            |
| CRED-04 | Customer ledger              | M   | Built, switched OFF (#220)       | Customers > a customer                                               |
| CRED-05 | Aging report                 | S   | Built, switched OFF (#220)       | Customers, with CSV; Owner                                           |

## 7. Reports (REP)

| ID     | Name                                      | P   | Status     | Where to test                                                                                                            |
| ------ | ----------------------------------------- | --- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| REP-01 | Dashboard                                 | M   | Partly     | Owner home > "Top items today" (Reports switch on); Owner. Built Dec 3, not tested; outstanding utang comes with step 12 |
| REP-02 | Sales by day, week, month, person, method | M   | Not tested | Reports (Settings > Features > Reports on); Owner. Built Dec 3                                                           |
| REP-03 | Gross profit (Owner only)                 | M   | Not tested | Reports > Profit; Owner. Built Dec 3                                                                                     |
| REP-04 | Best and slow sellers                     | S   | Not tested | Reports > Best and Slow sellers; Owner. Built Dec 3                                                                      |
| REP-05 | Inventory valuation                       | S   | Not tested | Reports > Stock value now; Owner. Built Dec 3                                                                            |
| REP-06 | Any report to CSV                         | S   | Not tested | Reports > Summary, period and Items CSV; Owner. Built Dec 3                                                              |

## 8. System (SYS)

| ID     | Name              | P   | Status | Where to test                                                                                           |
| ------ | ----------------- | --- | ------ | ------------------------------------------------------------------------------------------------------- |
| SYS-01 | Store settings    | M   | Tested | Settings > Store; Owner                                                                                 |
| SYS-02 | Device tags       | M   | Tested | Settings > Users > a user (devices); Owner                                                              |
| SYS-03 | Audit log         | M   | Tested | Settings > Audit log; Owner                                                                             |
| SYS-04 | Encrypted backups | M   | Partly | Tested: the first production backup opened with the key (Nov 29). The restore rehearsal: date to be set |

## 9. Approvals (APPR)

| ID      | Name                                 | P   | Status | Where to test                                          |
| ------- | ------------------------------------ | --- | ------ | ------------------------------------------------------ |
| APPR-01 | Staff changes become requests        | M   | Tested | Any edit, adjustment, void or return; Special or Sales |
| APPR-02 | A request keeps what changes and why | M   | Tested | Approvals > a request; Owner                           |
| APPR-03 | Live Approvals list with a badge     | M   | Tested | Approvals; Owner                                       |
| APPR-04 | Approval applies exactly as asked    | M   | Tested | Approvals > Approve; Owner                             |
| APPR-05 | Requester sees the status            | M   | Tested | My requests; Special or Sales                          |

## 10. Attendance (ATT)

| ID     | Name                                           | P   | Status                  | Where to test                                                                                                                                             |
| ------ | ---------------------------------------------- | --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ATT-01 | Clock in and out once a day                    | M   | Tested                  | Attendance; Sales                                                                                                                                         |
| ATT-02 | Location read at clock-in                      | M   | Tested                  | Attendance; Sales (on staging, the store location set in Settings)                                                                                        |
| ATT-03 | Inside allowed, far away refused               | M   | Partly                  | Attendance; Sales. The check at the shop itself is at production setup (GO-LIVE step 4)                                                                   |
| ATT-04 | No location: allowed and flagged               | M   | Tested                  | Attendance with location blocked; Sales; Owner > Attendance > Today                                                                                       |
| ATT-05 | Location only at the tap; offline waits 30 s   | M   | Not tested              | Attendance offline (Airplane mode); Sales and Special. #148, tests on Mon Nov 30 (D1-D5)                                                                  |
| ATT-06 | Late rule and late deduction                   | M   | Tested                  | Attendance; Sales; Owner > Attendance > Summary                                                                                                           |
| ATT-07 | Attendance settings                            | M   | Tested                  | Settings > Attendance; Owner                                                                                                                              |
| ATT-08 | A person's own clock-in time                   | S   | Not tested              | Settings > Features > "Own clock-in times" on, then Settings > Users > a staff member > "Own latest time in"; Owner. Built Nov 30 (switch off by default) |
| ATT-09 | Settings apply from the next clock-in          | M   | Tested                  | Settings > Attendance, then a new clock-in; Owner and Sales                                                                                               |
| ATT-10 | Pay for a day                                  | M   | After go-live (step 14) | Today: day credit and the flat deduction show in Summary                                                                                                  |
| ATT-11 | Fix requests and the Owner's fixes             | M   | Partly                  | Attendance > a day > Fix; Sales, then Approvals; Owner. Re-test #132 checks 5-7 (full test)                                                               |
| ATT-12 | Clock taps work offline                        | M   | Tested                  | Attendance offline; Sales (sync count re-check on Mon Nov 30, check C)                                                                                    |
| ATT-13 | Server computes distance, lateness, day credit | M   | Tested                  | Owner > Attendance > Days; Owner                                                                                                                          |
| ATT-14 | Owner's board and Summary                      | M   | Tested                  | Owner > Attendance > Today and Summary (CSV passed Nov 29); Owner                                                                                         |
| ATT-15 | Staff see their own days                       | S   | Tested                  | My attendance; Sales                                                                                                                                      |
| ATT-16 | Clock in before the first sale                 | S   | Tested                  | Sell before clocking in; Sales (offline too, #146)                                                                                                        |

## 11. Payroll (PAY)

| ID     | Name                           | P   | Status                                   | Where to test                                             |
| ------ | ------------------------------ | --- | ---------------------------------------- | --------------------------------------------------------- |
| PAY-01 | Pick the pay period            | M   | Built, switched OFF (#195)               | Payroll ("Payroll" switch); Owner                         |
| PAY-02 | Draft payslips from attendance | M   | Built, switched OFF (#195)               | Payroll ("Payroll" switch); Owner                         |
| PAY-03 | Additions and deductions       | M   | Built, switched OFF (#197)               | Payroll ("Payroll" switch); Owner                         |
| PAY-04 | Cash advances (vale)           | S   | Built, switched OFF (#194, #195)         | Payroll ("Payroll" switch); Owner                         |
| PAY-05 | Warnings before finalizing     | M   | Built, switched OFF (#197)               | Payroll ("Payroll" switch); Owner                         |
| PAY-06 | Finalize and lock              | M   | Built, switched OFF (#197)               | Payroll ("Payroll" switch); Owner                         |
| PAY-07 | Mark paid                      | M   | Built, switched OFF (#199)               | Payroll ("Payroll" switch); Owner                         |
| PAY-08 | Payslip                        | M   | Built, switched OFF (#199)               | Payroll > a run > Open payslip; staff: More > My payslips |
| PAY-09 | Payroll history and CSV        | M   | Built, waiting for the owner's OK (#202) | Payroll > Pay history; Owner                              |

## 12. Quality (NFR)

| ID     | Name                                  | P   | Status                  | Where to test                                                                     |
| ------ | ------------------------------------- | --- | ----------------------- | --------------------------------------------------------------------------------- |
| NFR-01 | Fast search, fast sale                | M   | Not tested              | Sell search; Sales. Never measured with 10,000 products (the store has about 100) |
| NFR-02 | Offline selling and clock-in          | M   | Tested                  | Sell and Attendance offline; Sales (the #146 re-test passed Nov 29)               |
| NFR-03 | App opens from its cache              | M   | Tested                  | Open the installed app with no internet; Sales                                    |
| NFR-04 | Security on the server only           | M   | Tested                  | pgTAP tests in CI (every pull request)                                            |
| NFR-05 | Sales and stock append-only           | M   | Tested                  | pgTAP tests in CI                                                                 |
| NFR-06 | Every sensitive action traced         | M   | Tested                  | Settings > Audit log; Owner                                                       |
| NFR-07 | Backup and restore                    | M   | Partly                  | Restore rehearsal on staging, to be set                                           |
| NFR-08 | Phone first, 360 px, 44 px targets    | M   | Not tested              | Every screen on a phone; Round 3 (phone only) done Dec 6, test to be set          |
| NFR-09 | 20 users, 30 devices, 10,000 products | M   | Not tested              | Not load tested; the design was checked against the Free plan                     |
| NFR-10 | No running costs                      | M   | Tested                  | Free plans only; nothing that can bill                                            |
| NFR-11 | Customer data limited                 | M   | After go-live (step 12) | Customers come with utang                                                         |
| NFR-12 | TypeScript, lint, pgTAP in CI         | M   | Tested                  | CI on every pull request                                                          |

## 13. Security (SEC)

| ID     | Name                                 | P   | Status | Where to test                                                                                                                                                                                           |
| ------ | ------------------------------------ | --- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEC-01 | Sign-up off                          | M   | Tested | Supabase Auth settings (production setup check)                                                                                                                                                         |
| SEC-02 | No profile or inactive: no access    | M   | Tested | pgTAP tests in CI                                                                                                                                                                                       |
| SEC-03 | First Owner by a one-time script     | M   | Tested | Staging done; the Dec 6 note that production had its Owner was wrong: production had no users (found Dec 22, 2026), so the script is run there once from git history and deleted again (GO-LIVE.md)     |
| SEC-04 | Deactivation ends access at once     | M   | Tested | Settings > Users > Deactivate; Owner                                                                                                                                                                    |
| SEC-05 | Owner 2-step; strong staff passwords | M   | Tested | Sign-in as Owner (phone check passed Nov 29); new password for a staff user                                                                                                                             |
| SEC-06 | CAPTCHA and rate limits              | M   | Tested | Sign-in and password reset (Turnstile)                                                                                                                                                                  |
| SEC-07 | Column privileges and checks         | M   | Tested | pgTAP tests in CI                                                                                                                                                                                       |
| SEC-08 | Every function checks the caller     | M   | Tested | pgTAP tests in CI                                                                                                                                                                                       |
| SEC-09 | Product photo storage rules          | M   | Tested | Products > Photo; Special                                                                                                                                                                               |
| SEC-10 | Keys only in secrets                 | M   | Tested | Supabase and GitHub secrets (no keys in the repository)                                                                                                                                                 |
| SEC-11 | Public repository rules              | M   | Tested | Secret scanning, Dependabot and `npm audit` in CI                                                                                                                                                       |
| SEC-12 | Web security headers                 | M   | Tested | Release check: `curl -I` on the site (README, release step 9)                                                                                                                                           |
| SEC-13 | Lost device                          | M   | Tested | Sign out everywhere and the idle lock; Owner                                                                                                                                                            |
| SEC-14 | Alerts to the Owner                  | M   | Partly | Owner home > "Needs a look"; Owner (built Nov 29, not tested yet). Failed sign-ins: the developer's weekly look at the Supabase sign-in logs, not the card (the owner, Nov 29)                          |
| SEC-15 | Encrypted backups, rehearsed restore | M   | Partly | Backup opened with the key (Nov 29); restore rehearsal to be set                                                                                                                                        |
| SEC-16 | Security verification before go-live | M   | Partly | pgTAP covers every table and role (CI); OWASP Top 10 review done ([SECURITY-REVIEW.md](SECURITY-REVIEW.md), Nov 30: no high finding); Security Advisor and anon-key read at the release (README step 9) |

## Must haves not fully done before go-live

Not counting the ones moved after go-live by the owner's decisions (utang step 12, reports step
13, payroll step 14, sale corrections POS-11 and POS-12 right after go-live):

1. **SEC-14, alerts to the Owner: partly built (Nov 29).** The "Needs a look" card on the Owner
   home lists role changes, an Owner's new device, and 3 or more void or return requests by one
   person in a day (the owner's decision of Nov 29). Not covered: **repeated failed sign-ins**
   (Supabase keeps them only in its own logs, which the app can't read on the Free plan; the
   owner decided on Nov 29 that they stay off the card and are covered by the developer's weekly
   look at the Supabase sign-in logs, with Turnstile and Supabase's limits on repeated tries),
   function errors and usage spikes (the developer's checks). Not tested yet.
2. **SEC-16: the OWASP Top 10 review is done** ([SECURITY-REVIEW.md](SECURITY-REVIEW.md), Nov 30):
   no high finding, four low ones. Left for the release: the Security Advisor and the anon-key
   read (README step 9). Suggested before go-live: L3, sign-out also clears the store's
   checkout notes on the device.
3. **SYS-04, NFR-07, SEC-15: the restore rehearsal** on staging (date to be set).
4. **ATT-03: the location check at the shop** (one inside, one 200 m away), at production setup
   (planned).
5. **ATT-11: the rest of the step 11 re-test** (#132 checks 5-7), in the owner's full test (date to be set).
6. **SHIFT-01 and ATT-05: built, not tested yet** (see the next list).
7. **Round 3 done (Dec 6, 2026), built, not tested yet:** PROD-05 and INV-06 (the History
   pop-up, #174 and #176) and NFR-08 (every screen phone only). The Sale detail page's own Deals
   and Discount lines come after the release (the owner, Nov 30); the slip and the drawer
   report already show them apart (#143, #154, #156).
8. **REP-01 dashboard and POS-04 credit:** the parts that need utang or reports (top items,
   outstanding utang, credit sales) come with steps 12 and 13.

## Built, not tested yet (the owner tests these before the release)

- **SEC-14:** the "Needs a look" card on the Owner home (Nov 29).
- **SHIFT-01:** the opening count from empty by denomination; a difference from the last count
  shows only after the count is entered and then needs a reason (#140).
- **ATT-05:** offline clock taps wait up to 30 seconds for the location (#148; tests D1-D5 on
  Mon Nov 30).
- **PROD-05, INV-06, NFR-08:** the Round 3 screens, the History pop-up and phone only (Dec 6).
- **NFR-01, NFR-09:** never measured at 10,000 products or 20 people at once; the store has about
  100 products and fewer staff, so Claude recommends leaving these unmeasured.

## Guessed, confirm at the demo

**The demo's answers (the store owner, through the owner, Dec 6, 2026):** the shift is latest
time in 6:00 AM, earliest time out 6:00 PM, grace 15 minutes (setting values entered at
production setup); the late deduction starts at None; overtime is a setting only, none in
production; the store owner does the Owner work on a phone; the first week runs beside the old
way and the old way stops if every day matched (dates to be set); unofficial slips are
OK. **Still open:** work on a rest day, who approves when the Owner is away (the owner specifies
it after the UI work; nothing is built for it now), items sold in two units, paper sales entered
later, Senior/PWD discounts, VAT (stays off), flat late deductions. The Reports rules below were
not discussed: they stay as built, behind the Reports switch (OFF).

The parts built early behind switches (the owner's decision of Nov 29, 2026) use a setting
with the safest default wherever the store owner or the accountant hasn't answered. Each is
listed here as it is built:

- **Reports (REP-02, REP-03; Dec 3, 2026):** a sale counts on the Manila day it was made (the
  phone's time), not the day its drawer was counted; voided sales don't count; weeks start on Monday; amounts include VAT;
  gross profit subtracts refunds and adds back the cost of items returned to stock (damaged
  items' cost stays lost); a sale line without a cost (no stock-in with a cost yet) counts as
  cost ₱0 and the report says how many there are.

## Features in the app that are not in the SRS

None found that change what the app does: every screen maps to a requirement, and the extras the
design lacks are listed in SRS 7.2 ("What the app has and the design lacks is kept"). Small
helpers that are in the SRS only by a note: the "backup overdue" notice on the Owner home and
the heartbeat email (SYS-04), the "Open authenticator app on this device" link (SRS 7.2, phone
only).

## Open questions for the store owner (demo, Dec 5-6) and the accountant

From [DEMO-CHECKLIST.md](DEMO-CHECKLIST.md) and SRS 8:

1. Shift times and grace minutes. **Answered:** 6:00 AM to 6:00 PM, grace 15 minutes.
2. The late rule and amount (none, minutes, or flat). **Answered:** None in production.
3. P1: is overtime paid, and at what rate? **Answered:** a setting only, none in production.
4. P7: overtime only on a whole day? Waits for payroll (step 14).
5. P8: is work on a rest day late, or extra work? **Open.**
6. Who approves when the Owner is away? **Open:** the owner specifies it after the UI work.
7. Items sold in two units. **Open** (two products for now).
8. The switch: after the first week beside the current way matched (dates to be set).
   **Confirmed.**
9. Does the store owner use a phone or a laptop for the Owner work? **Answered:** a phone.
10. Daily rates and holiday pay (payroll, step 14).
11. Utang terms U1-U6 (step 12).
12. The product list: who types the about 100 products, and when.
13. **Accountant:** unofficial slips are OK (**answered**); Senior citizen and PWD discounts,
    VAT and flat late deductions are **open** (VAT off, no Senior/PWD discount, late None).
14. **SRS 8, still open:** customers shared across future branches or per branch; how paper
    sales (a dead phone) are entered later.
