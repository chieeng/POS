# Release notes

What each production release changes for the store, in plain words. The release pull request
(`dev` to `main`) copies its section. How to release is in [GO-LIVE.md](GO-LIVE.md),
"Release".

## v1.6.0: simpler screens, two new roles and the Google Sheet (date set by the owner)

**Simpler screens, for everyone:**

- Every screen and pop-up starts with the one thing that matters; the details are one tap away. Buttons,
  boxes to type in and choices each have their own look.
- Warnings are one line at the top, under the page's title.
- **Cash drawer:** the drawer and its report are one screen. What should be in the drawer stays hidden until
  the Admin taps Show. Any earlier day opens from the date.
- **Payment** says how much is still short.
- On the Dashboard, "Sales today" is after returns.

**New names and roles:**

- The role with full access is now called **Admin**. Only the name changed: the same people keep the same
  rights.
- **Owner** is a new role that only looks: today's sales, stock and staff, in large text. It changes nothing,
  and never sees pay, customers' debts, settings or costs. It does see the profit. It needs its own new account.
- **Attendance** is a new role for a second store's staff: clock in and out, their own days, and their vale.
  Nothing else opens.

**Second store** (used only after the Admin adds it in Settings > Store): its own location, work hours and
late rules. Attendance, Payroll and their CSV files then ask which store.

**Google Sheet copy** (off until the Admin connects it, see [GOOGLE-SHEET.md](GOOGLE-SHEET.md)):

- The records go by themselves into two Google files, about every 5 minutes. One is for the store; the private
  one has profit, costs, debts and pay.
- Long lists fold by month. An old month closes by itself, and its line keeps the totals.
- The Dashboard and Settings say so when the copy stops. Selling never waits for it.
- It is a copy to read, not a backup.

**For the release:** 10 database migrations and one new Edge Function (`sheet-sync`). Nothing in the old records
changes. In production the Google Sheet needs its own robot account and its own two files.

## v1.5.0: easier screens, and new parts to switch on (Wed Dec 30, 2026)

The new parts are built in and **switched OFF**; the Owner turns each one on in Settings > Features.

- **Held sales:** put a sale aside on the phone and take it up again later.
- **Physical count:** a blind count by the Owner or Special Sales; stock changes only when the
  Owner approves it.
- **Sale corrections:** staff ask the Owner to correct a sale entered wrong.
- **Utang:** customers with a limit, selling on utang, payments, each customer's ledger, and how
  old the balances are.
- **Payroll:** daily rates, vale, pay runs worked out from attendance, finalizing, marking as paid
  (a record only) and payslips. Staff see only their own finished payslips.

**A clearer look, not behind a switch:** a new, easier text style (Figtree), and 62 screens made shorter:
fewer words, one row of tabs for products and stock, and pop-ups with their buttons always in view.
The Owner's 6-digit code is checked by itself after the last digit.

**Faster every day, not behind a switch:**

- **Pay** is on Sell's bar, so a sale can be paid without opening the cart. A sale with no change
  goes straight back to Sell. A deal that fits waits in the cart.
- **Often sold** shows the products that phone sells most, once the store has 20 products.
- **Reasons are one tap** for a void, a return, a day to fix, taking out stock and more; or type
  your own. A return for "Defective" or "Expired" is stopped if everything would go back to stock.
- **Counting:** Next on the keyboard goes to the next box.
- **Stock-in** opens from a low product with that product on it, and offers its last cost.
- The Owner marks someone absent in fewer taps, and Sales history keeps the day after a look at a sale.

**Safer, not behind a switch:**

- **Prices:** with internet, a sale at an old price or discount is stopped and the new total shows.
  Sales made offline are kept, and the Owner sees them on the Dashboard.
- **Phones not used for 7 days** are signed out. Sales waiting on them are sent after signing in.
- **A daily limit per person** on new records, far above normal work.

Small fixes, not behind a switch: offline, the menu keeps the store's name; Approvals says when it
needs the internet; a day with a fix request waiting says "Fix asked"; and the audit log says a
drawer "was closed without a count".

## v1.4.0: selling, cash drawer, returns and attendance (Tue Dec 15, 2026)

Production is on v1.3.0 (build steps 0 to 5: sign-in, users, settings, products, approvals,
stock-in, photos and CSV export). v1.4.0 adds build steps 7 to 11 and the new look. It is the
first release with selling.

### What the store gets

- **The new look** ("price card and peso note"): grey page, black text, bold peso amounts, in
  light and dark mode. Lime marks only the money buttons: Pay, Complete sale, Open drawer and
  Close drawer.
- **Installable app** (step 7): staff add the app to the phone's home screen. Products and
  prices are kept on the phone, so searching works offline.
- **Cash drawer** (step 8): open the drawer with the opening cash (a reason when it differs
  from the last count); cash in and cash out with a reason; a blind count by peso note and coin
  (P1,000 down to P1) to close; only the Owner or Special Sales close, only the Owner reopens,
  with a reason. A drawer forgotten open is closed as "not counted" the next day, or counted
  later ("Counted later") before the new drawer opens. Drawer report on laptop and phone.
- **Selling** (step 9): search, cart, kg and L to 3 decimals, cash (rounded to the peso, with a
  Rounding line), GCash and Maya with their reference, split payments, a digital slip (not an
  official receipt), preset discounts and package deals set by the Owner. Sales made offline
  wait on the phone and are sent when the connection is back; staff can't sign out while sales
  are unsent. A sale that arrives after its drawer closed joins the next drawer and is flagged.
- **Sales history, voids and returns** (step 10): look up past sales; void a sale while its
  drawer is open (the Owner approves or voids directly); returns and refunds after that, within
  the return window (Owner setting, 30 days by default), refunding the share actually paid;
  GCash and Maya refunds are sent by the Owner outside the app with a reference; damaged
  returns are written off at cost. Every void and return is in the audit log, the drawer report
  and its CSV.
- **Attendance** (step 11): staff clock in and out once a day on their own phone at the store
  (location checked within the set radius; a weak GPS reading is allowed but flagged); taps made
  offline are sent later, and a tap more than 24 hours old is refused and fixed by request.
  Staff clock in before their first sale. Late, half days, early out and overtime minutes are
  worked out by the server from the Owner's settings. Staff ask the Owner to fix a day; the
  Owner fixes days directly, marks Absent or Rest day, and sets each person's rest day. The
  Owner's Attendance page: Today, History, Summary and CSV. Pay is worked out later, in payroll
  (step 14).
- **A reliable Online/Offline badge**: the app checks that the internet really answers, not only
  that Wi-Fi is connected.
- **Round 3 and phone only:** every screen has its final layout (the main thing raised, help
  behind (i)), made for phones; a laptop shows the same phone layout, centred.
- **Product History pop-up:** price and stock history of a product, with a date filter (Owner
  and Special Sales; costs for the Owner only).
- **Owner home:** a "Needs a look" card (role changes, an Owner's new device, 3 or more void or
  return requests by one person in a day) and a low-stock card that also lists products that
  are out of stock.
- **Faster sign-in:** the invisible security check starts as soon as the sign-in or unlock
  screen opens, so it is usually done before the password is typed, and the two account checks
  after the password run at the same time. The security check, the Owner's 6-digit code and
  "sign out everywhere" work as before.
- **Signing out** also clears the store's checkout notes saved on the phone (security review).
- **Built in, switched OFF** (Settings > Features, the Owner turns each on later): Reports
  (sales, profit, best and slow sellers, stock value, CSV) and a person's own clock-in time.
  While a switch is off, nothing of it shows anywhere.

### What changes in production when it is released

- The database gets every migration since v1.3.0 (about 22 files: drawer, sales, returns,
  attendance and their settings). They only add tables, columns and functions; existing
  products, users and settings are kept.
- New settings start at their defaults until the Owner sets them (production setup in
  [GO-LIVE.md](GO-LIVE.md)): return window 30 days, attendance times 8:00 AM to 6:00 PM with a
  15-minute grace and no late deduction, VAT off, cash rounding on, no GCash/Maya accounts, no
  discounts or deals, and no store location (clock-ins are allowed but marked "store location
  not set" until it is set from a phone inside the store).
- Every feature switch starts OFF.
- Phones and laptops that already opened the app show an "update" banner; staff tap it once.

### Not in this release (after go-live)

Sale corrections and the archive of old sales, then build steps 12 (utang), 14 (payroll) and 15
(polish, held sales, physical count, CSV import); reports are in, switched off. Push
notifications (step 6) were dropped.

### Known and left as is

- The auto-close audit line says "was never counted" even after a reopen (on the polish list).
- Small wording and look findings are collected in [POLISH.md](POLISH.md) for step 15.
