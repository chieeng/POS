# Polish list (build step 15, after go-live)

Small wording and look findings that don't affect money, stock or security wait here instead
of getting their own pull request (the owner's rule of Nov 21, 2026). Each line says where it
was found. Anything that touches money, stock or security is fixed before go-live instead.

## Done on Dec 19, 2026 (#222)

| Found                          | Screen     | What changed                                                                                  |
| ------------------------------ | ---------- | --------------------------------------------------------------------------------------------- |
| Nov 1, 2026 (drawer reopen)    | Audit log  | The auto-close line says "was closed without a count", which is true after a reopen too.      |
| Nov 24, 2026 (offline test)    | Menu       | Offline, the menu shows the store's last known name, kept on the phone until sign-out.        |
| Nov 25, 2026 (step 11 re-test) | Approvals  | Offline the first time: "Approvals need the internet. They show here once you are connected." |
| Nov 24, 2026 (#121 test)       | Attendance | Staff "Last 7 days": a day with a fix request waiting shows "Fix asked" instead of "Fix".     |
| Nov 29, 2026 (backup check)    | Backups    | On staging the second sentence ("has been notified") is left out; production keeps it.        |

## Nothing left to do

| Found                          | Screen      | Why                                                                                                                                              |
| ------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Nov 25, 2026 (step 11 re-test) | Attendance  | "Fix" already opens the form under the day tapped and scrolls to it (Round 3, #145 and #147).                                                    |
| Nov 25, 2026 (step 11 re-test) | Sell, clock | "On this phone" stays: the app is for phones only since Nov 29, 2026 (SRS 7.2). It is wording only, so the design session decides if it changes. |
