# Polish list (build step 15, after go-live)

Small wording and look findings that don't affect money, stock or security wait here instead
of getting their own pull request (the owner's rule of Nov 21, 2026). Each line says where it
was found. Anything that touches money, stock or security is fixed before go-live instead.

Checked by the design session on Dec 19, 2026:

- **Done:** "Ask to fix" opens as a sheet over the page, so it is no longer far from the row.
- **Closed, nothing to change:** the laptop sidebar, and "on this phone". The app is for phones
  only since Nov 29, 2026; the sidebar is not shown any more.
- **Waits for the owner's word:** the backup sentence. SRS SYS-04 sets it word for word.
- **Not look-only, for the build session:** the auto-close audit line (what is recorded),
  Approvals stuck on "Loading..." offline (behaviour), and the "Fix asked" note (needs data).

| Found                          | Screen      | Finding                                                                                                                                                                                                                          |
| ------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nov 1, 2026 (drawer reopen)    | Audit log   | The auto-close line says "was never counted" even after a reopen whose drawer had been counted before.                                                                                                                           |
| Nov 24, 2026 (offline test)    | Sidebar     | Offline, the laptop sidebar shows "POS" instead of the store name; keep the last known store name on the device.                                                                                                                 |
| Nov 25, 2026 (step 11 re-test) | Attendance  | On a phone, "Ask to fix" opens the request form at the top of the page, far from the row tapped: scroll it into view.                                                                                                            |
| Nov 25, 2026 (step 11 re-test) | Sell, clock | Offline notes say "on this phone" also on a laptop: say "on this device".                                                                                                                                                        |
| Nov 25, 2026 (step 11 re-test) | Approvals   | Offline, the first time stayed on "Loading..." instead of saying it needs internet (later it showed the offline copy).                                                                                                           |
| Nov 24, 2026 (#121 test)       | Attendance  | Staff "Last 7 days": a day with a fix request waiting shows no "Fix asked" note; it needs the requests on that screen.                                                                                                           |
| Nov 29, 2026 (backup check)    | Owner home  | On staging, "Data backup is overdue. Your system administrator has been notified." is not true: nobody is emailed on staging (only production, once `GO_LIVE` is on). Say so on staging, or leave the second sentence out there. |
