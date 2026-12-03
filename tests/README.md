# Tests for the Student Data Anonymizer

These tests check `student-data-anonymizer.html` without changing it. The page itself still needs nothing installed.

## Run them

Requires Node.js 18 or newer.

```
cd tests
npm install   # first time only: installs jsdom, a simulated browser
npm test
```

Every line prints `PASS` or `FAIL`, and each suite ends with `All passed` or a count of failures. `npm test` exits with an error if anything fails.

- `npm run test:core` runs only the logic tests (no install needed).
- `npm run test:page` runs only the page tests.

## What's covered

- **`core.test.mjs`** tests the page's `Core` module directly: CSV parsing and separator detection, encoding, key files, decoding, the wrong-key check and its odds, and spreadsheet-formula protection.
- **`page.test.mjs`** loads the real page in jsdom and uses it like a person would: it drops files, clicks buttons and reads what the page shows.

Test names starting with `P1-` or `P2-` refer to findings from the first Codex review, and `R4` to `R6` to the fourth to sixth reviews. `R7` covers the seventh review (Claude): UTF-16 and other non-text files (R7-1), a report title above the header (R7-2), AnonymousIDs mentioned inside other columns (R7-3) and spaces around quoted values (R7-4). The other tests are named by topic.

## What isn't covered

jsdom isn't a real browser. Before relying on a change, also try the page in Chrome or Safari: file downloads, dragging files from the desktop, the page layout and the page's security policy (no network access) can only be checked there.

## Test data

All students in these tests are generated or come from the page's built-in fictional demo. Never add real student data to this folder.
