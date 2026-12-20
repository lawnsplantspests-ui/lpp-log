# Apps Script (the server side of LPP Log)

The app's data lives in a Google Sheet, and the code that reads and writes
that sheet lives in Google Apps Script — **not** in this repo automatically.
Google does not version it the way GitHub does, so copies are kept here by hand.

| File | What it is |
|---|---|
| `lpp-log-backend-v10.gs` | The backend as of 2026-10-03 (v9 + getLog returns Job Start / Job End) |
| `nightly-backup.gs` | Makes a dated copy of the sheet every night (keeps the newest 30) |
| `year-end-archive.gs` | Every Jan 5th: saves last year's month tabs as a final-record sheet + PDF, then hides those tabs |

## Whenever the Apps Script changes

Paste the new version over the `-v9` file (rename to the new version number)
and commit. That way there is always a copy that isn't inside Google.

## Services tab layout

The service list is JSON in column B of the `DATA` rows. Since 2026-10-11
(LPP Log script v22, FieldPro script v15) it continues in B3, B4 … once it
passes 40,000 characters, because Google Sheets refuses cells over 50,000.
Pieces after the first start with `~`; to read by hand, drop each `~` and join
in order. While it fits in one cell, B2 holds plain JSON exactly as before.
The FieldPro backend reads and writes this tab the same way.

## Sheet

`1ZLuqBz61IXa5CEQieNQbhTLxH6EJYGmxJiXjeyaswa0`

## Wrong-password limit (2026-10-14)

The backend now limits password guessing: after 50 wrong passwords in an hour
from anyone, password checks pause for an hour (the app shows "Try again in
about N minutes"). Phones that have already unlocked with the current password
keep working during a pause. One device gets 10 wrong tries an hour. The
remembered devices sit in Script Properties as `KNOWN_DEVICES` (hashed); it is
safe to delete that property, and changing `APP_KEY` forgets them all anyway.
Settings are the `PW_…` lines near the top of the script.

## Years and month tabs (2026-12-20)

- One sheet for every year. Each entry goes to the tab for its own date
  (`Mon_YYYY`, e.g. `Jan_2027`); the tab is made with headers on the first
  entry of a month. Customers, Products and Services are not per-year.
- Don't start a new spreadsheet each year: LPP Log and FieldPro find tabs by
  name. FieldPro reads this year's and last year's tabs.
- Every January 5th `year-end-archive.gs` saves last year's tabs to the Drive
  folder "LPP Log Year-End Records" (sheet + PDF) and hides them in the live
  sheet. Hidden tabs still load in both apps.
- PA requires keeping application records at least 3 years
  (7 Pa. Code § 128.35(e)). Keep the year-end records; never delete them.
- About every 3 years (first time: early 2030, for 2026), the oldest year can
  come out of the live sheet to keep it fast, once its final record is
  confirmed in Drive. Keep the current and last year in the live sheet
  (FieldPro uses last year's rates). Ask Devon before deleting any tab.
