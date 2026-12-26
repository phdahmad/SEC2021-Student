# SEC2021 · My Work

A static student page for SEC2021 «مقدمة في الحوسبة والبرمجة» (Umm Al-Qura University). Each student signs in
with their university ID and a private access code and sees only their own marked
work, feedback and scanned sheets.

- No server. Everything is decrypted in the student's browser with Web Crypto.
- One encrypted bundle per student: AES-GCM-256, key from PBKDF2-SHA256
  (600,000 iterations) + HKDF; new salts and IVs on every build.
- Bundle file names are derived from the ID and the code, so neither the ID nor the
  file can be found without both.
- All bundles are padded to the same size.
- Student data is **never** in this repository. The build reads it from a folder
  outside the repo and refuses to output anything that is not encrypted.

## Commands (Node 20+)

| Command | What it does |
|---|---|
| `node tools/tokens.mjs` | Gives an access code to every student who has none |
| `node tools/teacher.mjs [--new-code]` | Creates the teacher's own sign-in (`teacher.csv`: ID + 24-character code, never printed) |
| `node tools/build.mjs` | Encrypts all bundles into `dist/` and runs the guard |
| `node tools/guard.mjs` | Checks `dist/` again |
| `node tools/reissue.mjs --id <ID>` | New code for one student; re-encrypts only that bundle |
| `node tools/deploy.mjs` | Publishes `dist/` to `gh-pages` as one commit with no history |
| `node tools/verify-dist.mjs` | Before publishing: opens every bundle in `dist/` with that student's real code (never printed), checks scores and page images against the approved results, and that wrong or other students' codes open nothing |
| `npm test` | Security and importer tests (fake data only) |

Set the data folder in `local.config.json` (copy `local.config.example.json`).

Fonts: Inter, Crimson Pro, JetBrains Mono and Tajawal (Arabic) under the SIL Open Font License (`src/fonts/OFL.txt`).

## Teacher pages (never published)

| Command | What it does |
|---|---|
| `node tools/review-page.mjs --batch <ID>` | Writes `batches/<ID>/review.html` in the data folder |
| `node tools/results-from-review.mjs --batch <ID> [--approve "..."]` | Builds `results/<ID>.json` from the draft + saved review and lists the differences |
| `node tools/review-hub.mjs` | Writes `review/index.html` (one card per batch) in the data folder |
| `node tools/import-xlsx.mjs --roster` | Writes `roster.csv` from the marking workbook (never overwrites) |
| `python tools/scan-pages.py --batch MID --per-sheet 5 --stride 6 --extra 2` | Page images (`web/<ID>_p<n>.webp`, width 1400) from the scan PDF, placed by each student's scan position; checks blank and written pages |
| `node tools/import-xlsx.mjs --batch MID` (or `Q1`, `Q2`) | Imports marks already graded in Excel into `<ID>.draft.json`, matched by university ID, and compares every total with the workbook |

The importer reads `gradebook.json` (where the workbooks are) and `batches/<ID>/content.json`
(titles, topics, explanations, true/false key, page numbers, Arabic feedback per deducted part) from the data folder.

The feedback text is built by `review/feedback-core.js`, shared by the review page preview and
`results-from-review.mjs`. Feedback is Arabic; course terms stay in English and are isolated with `<bdi>`.

## Checks

- `npm test` — node tests with fake data.
- `node tests/demo.mjs <empty dir>` — a full fake demo (nine fake students, real-strength build).
- `python tests/browser-check.py <dist> <tokens.csv> <shots>` — student page, Arabic/English, light/dark, 360/1280 px.
- `python tests/review-check.py <data> <shots>` — hub and review pages from `file://`.

## Marks given in full to everyone (grants)

A promise such as «the Office items count in full for every student» goes in the batch's
`content.json` as `grants`: `[{ id, titleAr, headingAr, noteAr, groups: [{ labelAr, items: ['1-13', '3-3', '4-ب', …] }] }]`
(items are objective labels or essay part labels; `Q4:ب` when part labels repeat).
The review page keeps the marks the sheet earned and tags granted items «كاملة للجميع»; the score
that counts has the grant applied. The student sees a card with each group's marks before and
after, the total before and after, and the share of the course grade before and after.

## Teacher sign-in (view only)

With `teacher.csv` in the data folder, the build adds one more bundle, the same size as the others.
Signing in on the portal with the teacher ID and code lists all students with their marks and opens
each student's page as the student sees it. The bundle holds the list and the key material of that
build for each student bundle, never a student code; student codes are not changed. Whoever has the
teacher code sees everyone's work: replace it with `--new-code`, then build and publish.
Marks are edited only in the local review pages.

Check: `python tests/teacher-check.py <data> <dist> <shots>` on a fake demo.
