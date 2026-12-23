# Plan after go-live

The work after the switch (date to be set, [GO-LIVE.md](GO-LIVE.md)), in order: sale corrections, the archive of old
sales (by the end of January 2027), then build steps 12 to 15 (SRS 8). For each: what the SRS
already decides (built without asking), how it is split into pull requests, and the questions
only the owner can answer. Questions are never guessed: the parts that need them wait, and
the rest is built. Answers go into the SRS in the next pull request.

The owner's decision of Dec 7, 2026: the release is cut first as `release/v1.4.0`; after the
cut these parts are merged into `dev` switched OFF (staging only), each with the owner's OK,
and reach the store in a later release the owner picks. Order: payroll, held sales, physical
count, sale corrections, utang.

## 1. Sale corrections (SRS POS-11, APPR-01, SHIFT-04, NFR-05)

**Decided by the SRS:** staff open a sale that was entered wrong, change items, quantities,
discount (a preset or deal only), payment method or customer, and send it to the Owner with a
reason; the Owner sees the original and the corrected sale side by side and approves or
rejects; the Owner can correct directly. Staff never type a price: the original lines keep
their price, added items take today's price. A higher total is collected, a lower one refunded
as a return (POS-10). The original sale is never edited: it is marked `corrected` and the new
sale points to it (`correction_of`). Every correction is audit-logged and on the drawer report
and its CSV.

**Pull requests:** (1) database: the correction request, approval and the new sale, with stock
movements for what changed; (2) the screens: "Correct this sale", the side-by-side approval,
My requests; (3) the drawer report and CSV lines.

**Questions for the owner (money): decided Dec 7, 2026, all as recommended (SRS POS-11):**

- C1. The difference collected or refunded: does it go into **today's** open drawer (as a
  return's refund does now)? Recommended: yes, today's drawer, and the report names the
  original sale.
- C2. How long after the sale can it be corrected: the return window (30 days by default), the
  sale's own drawer only, or another limit?
- C3. A sale that already had a return, or was corrected once: may it be corrected again?
  Recommended: one correction per sale, none after a return (then it's a return).
- C4. Changing the payment method (for example cash to GCash): the cash leaves the drawer and
  the GCash reference is typed; is that right, and who may do it (staff with approval, or the
  Owner only)?
- C5. "Customer" can be corrected only once credit customers exist (step 12). Recommended: the
  customer part comes with step 12.

### Also after the release: the Sale detail page's Deals and Discount lines

The slip and the drawer report already show Deals and Discount apart. The Sale detail page
can't yet, because a saved sale line doesn't say whether its discount came from a deal or a
preset (#143). It needs that mark on each saved sale line, then the design session's screen.
The owner's decision of Nov 30, 2026: after the release.

### Also after the release: "No time out" on the Owner home

The Round 3 board of the Owner home has a "No time out" row. The design session left it out
(Dec 6, 2026) because it needs data the home doesn't load yet (the open days of the last 30
days, as on Attendance > Today). It is shown on Attendance > Today now. After the release: a
small read on the home, then the design session's row.

## 2. Archive of old sales (SRS 7.1, "Archive plan"; by the end of January 2027)

**Decided by the SRS:** once a year, sales and their lines older than the period still open to
returns and corrections are exported into the backup, and the app keeps their daily totals so
reports stay whole. No sale gets its own audit line. The export and its restore are tested.

**Pull requests:** (1) a daily totals table and the function that fills it; (2) the yearly
archive run (export, check, remove), with a restore test on staging; (3) reports reading the
daily totals for archived days.

**Questions for the owner (data that can't be undone):**

- A1. The SRS says both "built right after go-live" and "built and tested before go-live" for
  the archive. Recommended: after go-live, by the end of January (the database has years of
  room), and the SRS sentence fixed.
- A2. How old must a sale be before it is archived? Recommended: older than 13 months, so a
  full year plus the return window stays in the app for comparisons.
- A3. Who runs it: the developer, once a year in January, with a backup made just before.
  Recommended: yes, never automatic.

## 3. Step 12: customer credit (utang) (SRS CRED-01 to CRED-05, APPR-01, SHIFT-04)

**Decided by the SRS:** credit customers (name, phone, address, credit limit, active); a
credit sale needs a chosen customer; a sale over the limit needs the Owner's approval;
payments against the balance (cash, GCash, Maya) with an on-screen acknowledgment; a ledger
with a running balance; aging (0-30, 31-60, 61-90, 90+ days); utang collected on the drawer
report.

**Pull requests:** (1) customers and the ledger (database); (2) customers screens; (3) credit
as a payment method in checkout, with the over-limit request; (4) payments and the
acknowledgment; (5) aging report and drawer report lines.

**Questions for the owner (utang terms): decided Dec 7, 2026, all as recommended (SRS CRED-02,
CRED-03): U1 Sales and Special Sales within the limit; U2 the Owner sets every limit, ₱0 until
set; U3 none; U4 yes; U5 per store; U6 as recommended.**

- U1. Who may sell on credit: Special Sales and Sales, or Special Sales only?
- U2. A default credit limit for a new customer, or always set by the Owner?
- U3. Any due date, interest or penalty? Recommended: none in the app (none in the SRS).
- U4. Can a sale be paid part cash, part utang?
- U5. Customers shared across future branches or per branch (SRS open question)?
  Recommended: per branch now (one store).
- U6. Paying utang by GCash or Maya: the reference is typed as for sales; does it count in a
  drawer? Recommended: cash payments go into today's drawer, GCash/Maya don't (as sales).

## 4. Step 13: Owner dashboard and reports (SRS REP-01 to REP-06)

**Decided by the SRS:** dashboard (today's sales, transactions, top items, low stock,
outstanding utang); sales by day, week, month and range, by salesperson and by payment method;
gross profit at the cost recorded with each sale (Owner only); best and slow sellers;
inventory value at cost and at selling price; CSV of any report.

**Pull requests:** (1) report functions in the database (computed on the server, small
answers, within the Free plan's egress); (2) dashboard; (3) sales and profit reports; (4)
sellers and inventory value; (5) CSV.

**Questions:** none needed to start. Utang on the dashboard waits for step 12.

## 5. Step 14: payroll (SRS PAY-01 to PAY-09, ATT-10)

**Decided by the SRS:** the Owner picks the period; one payslip per active staff member from
attendance (whole and half days × daily rate, minus late deductions); additions and
deductions with a note; cash advances (vale) deducted in the next run, in full or split;
warnings for pending attendance fixes and negative pay; finalizing locks the period, reopening
is Owner-only and logged; paid date, method and reference; payslip as an image or PDF; staff
see their own; history and CSV. Government contributions and withholding tax are not
computed.

**Pull requests:** (1) daily rates (Owner only) and cash advances; (2) the run and payslips;
(3) additions, deductions, warnings, finalize and reopen; (4) mark paid, payslip image/PDF,
staff view; (5) history and CSV.

**Being built (the owner's OK of Dec 6, 2026, "do your payroll plan"):** the five pull requests
above, in order, behind the Payroll switch (OFF), each merged only with the owner's OK and after
the v1.4.0 release. Parts 1 and 2 are merged into `dev` (switched off); part 3 is open. Defaults the owner accepted
until he or the accountant says otherwise, each easy to change: P1 overtime is not worked out
(the Owner adds it as an addition with a note; the recorded minutes show on the draft for
information); P2 holiday pay is an addition typed by the Owner; P3 production starts with no late
deduction (staging keeps the flat ₱50 for tests); P4 the Owner types each rate in the app (Owner
only, never in the repository or a message); P5 a half day is half the daily rate, and a day
starting with the afternoon shift counts 0.5 unless the Owner set it to a full day. Daily rates
and advances are for Sales and Special Sales only (the Owner is not paid through payroll).

**Questions for the owner (payroll rates, wait for the demo):**

- P1. Overtime: paid or not, and at what rate (the minutes are already recorded)? The demo
  (Dec 6, 2026): a setting only, none in production until payroll.
- P2. Holiday pay: an addition typed by the Owner (SRS), or worked out from a holiday list?
  Recommended: typed by the Owner.
- P3. The flat late deduction amount, if the store uses one (ATT-06).
- P4. Each person's daily rate (entered by the Owner in the app; never in the repository).
- P5. Is a half day always half the daily rate?
- P6. **Decided (the owner, Nov 27): as recommended (SRS PAY-02).** (the owner's step 11 test) Late minutes on a day with **no time out**: Summary's
  "late" total counts them (Test Two 188 min, 168 of them on Nov 24), because lateness is always
  recorded (ATT-06). Pay already waits: the flat deduction and the minutes payroll prices count
  only closed days. Recommended: payroll keeps using closed days only; Summary keeps the record
  but shows the minutes of open days apart ("168 min on a day with no time out").
- P7. **Asked at the store-owner demo (Dec 5 - 6), with P1.** (Nov 27) Overtime on a short day: Test Special 5 worked 2 minutes (7:36-7:38 PM on Nov 23)
  and got 98 minutes of overtime, counted from the earliest time out (6:00 PM). Recommended:
  payroll pays overtime only on a whole day (a time in by the morning start and a time out after
  the earliest time out); the minutes stay recorded either way.
- P8. **Still open after the demo (Dec 6, 2026).** (the owner's #145 test, Nov 29) Work on a
  usual rest day: Test Two worked on her rest day (a Sunday) and the day counts as late, with the
  flat deduction expected. Is rest-day work late, or extra work (and paid more)? Recommended: not
  late; the rest-day rate is asked of the accountant. Until it is decided, the app counts it as
  it does now.

## 6. Step 15: polish (SRS 8, Phase 5; docs/POLISH.md)

**Decided by the SRS:** held sales, a physical count (differences need the Owner's approval for
Special Sales, APPR-01), CSV import of products, the screens not yet restyled to the new look,
and the [POLISH.md](POLISH.md) list.

**Pull requests:** one per item; the POLISH.md list in small groups.

**Also for this step (asked by the design side, Nov 25, 2026; the owner said after the
release):**

- **"Fix asked" on a staff day.** On My attendance, "Last 7 days" shows "Fix asked" on a day
  with a fix request still waiting for the Owner. It needs a new query: the person's own waiting
  `attendance_fix` requests (their own only, by Row Level Security; a few rows), matched to the
  day. Ask to fix is hidden on that day while it waits.

**Questions for the owner:**

- S1. Held sales: decided Dec 7, 2026 (SRS POS-05): on the phone only, at most 10, deleted on
  sign-out, so no one else finishes it.
- S2. Physical count: decided Dec 7, 2026 (SRS INV-07): blind; the differences show only to the
  Owner in the request.
- S3. CSV import: the columns of the go-live product sheet (GO-LIVE.md) are used.

## Other open questions from the SRS (wait for the demo and the accountant)

- Senior citizen and PWD discounts (the law's 20% with VAT exemption, or 5% on basic
  necessities) and whether the store is VAT registered.
- If VAT registered: are unofficial slips enough (the accountant).
- Items sold in two units (per stick and per pack): two products for now. Still open after the
  demo (Dec 6, 2026).
- Sales written on paper when a phone is dead: how they are entered later. Still open.
- Who approves when the Owner is away: the owner specifies it himself after the UI work is
  finished (Dec 6, 2026). Nothing is built for it now.

Answered at the demo (Dec 6, 2026): unofficial slips are OK (the accountant); VAT stays off and
there is no Senior/PWD discount until the accountant answers; the late deduction starts at
None.
