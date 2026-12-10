# Connecting products to Integrata Documents — SmartAppt Gold and Integrata Ledger

Version 1 · 9 Dec 2026 · Sambamurthy R

Integrata Documents is its own product (see *Integrata Documents — product specification*). This document is about the
other side: how a product stores and shows its files in Documents through the public API, starting with SmartAppt Gold
and Integrata Ledger. Documents itself needs no change for any of this — a connected product is a holder of an API key,
like any outside system.

## Before you build (for the build session)

- **Repos:** `rsambamurthy/smart-appt-app` (Gold; live branch `feature/accounting-v2`, PRs go into it) and
  `rsambamurthy/integrata-ledger` (Ledger; `main`). Read each repo's `CLAUDE.md`, and `integrata-platform/STANDARD.md`.
- **Depends on:** Documents release steps 1–5 (the product, its public API and keys) and `documentsClient` /
  `DocumentData` in `@integrata/api-kit`. No product writes its own Documents client.
- **How the work is delivered:** a branch and a pull request per step; the owner merges after CI passes. Nothing is
  deployed without the owner's go-ahead. Keys go only into the product's sealed settings or Railway variables.

## The pattern every product follows

1. **One Documents workspace per customer company.** The company's administrator (or Integrata staff for them) creates
   it, or uses the one they have. With Sign in with Integrata both are linked to the same Integrata company.
2. **A folder per product.** The administrator creates the product's folder (e.g. `/SmartAppt Gold`) and, under
   Administration → Connected products, issues a key **limited to that folder**: Read and write for the product that
   files documents, Read for one that only shows them.
3. **The product stores the key** under its own Administration → Integrations → Integrata Documents (URL + key, sealed
   with the kit's `secretBox`, a **Test connection** button, never shown again). Without a key the product works as
   before.
4. **The product's server is the only caller.** Screens never talk to Documents: they call the product's own routes,
   which check the person's permission in the product, then call Documents with the key and the person's ref and name.
5. **The product keeps only document ids** (and what it needs for its lists: title, type), never the file.
6. **Screens use the kit.** `AttachmentsCard` (a record's files: name, type, size, added by, Open, Add, Remove with a
   reason) and `DocumentPicker` (choose a file already in Documents) in `@integrata/ui`, so every product shows files
   the same way.

## SmartAppt Gold

**Where its files go.** Folder `/SmartAppt Gold` in the association's workspace, with
`/SmartAppt Gold/Accounting/<financial year>/<voucher type>/<voucher number>/` for voucher files and
`/SmartAppt Gold/Association documents/<category>/` for bye-laws, agreements, insurance, minutes and annual reports.
Gate photos stay in Gold (personal data with their own purge rule).

**Switch per association.** Administration → Integrations → Integrata Documents holds the key. While no key is set,
Gold stores files in its own database as today. Gold's screens read both places during the move, so nothing disappears.

1. **Voucher files.** `attachDocument` (journal.service.ts) uploads through `documentsClient` and links the document to
   `gold · journal_entry · <entry id>` (label "Payment voucher PV-2026-27-0042", link back to the voucher). A voucher
   can hold several files: new table `journal_entry_documents` (entry id, document id, title, type, added by, added
   at). The same checks stay: no change on a cancelled entry or in a closed year.
2. **Expenses and payments.** An expense's bill (`INVOICE`) and a payment's proof (`PAYMENT_PROOF`) are uploaded once
   and linked to both the expense or payment and the voucher it posts. The unused `invoice_s3_key` and
   `receipt_s3_key` columns are dropped.
3. **Cancel and correct.** When an entry is cancelled and a correction posted, its documents are linked to the new
   entry too (`journal_entry_documents` rows and a Documents link); the cancelled entry keeps its own. A person removes
   any that no longer apply.
4. **Screens.** Voucher, expense and payment screens use `AttachmentsCard` through Gold's routes
   (`GET/POST/DELETE /api/v1/accounting/journal/:id/documents`, `POST …/documents/:docId/link`): `accounting.view` to
   open, `accounting.post` to add or remove. "Remove" unlinks the file from this record; it is deleted in Documents
   only when no record is left linked to it. New routes go into `tests/fixtures/access-before.json`.
5. **Association documents.** Gold's document-repository screens (web) and its API for the mobile apps read from
   Documents through Gold's server. The mobile apps' endpoints keep their shape (Gold streams the file or redirects),
   so the apps need no new release and older installed versions keep working.
6. **To Ledger.** `voucherOf` adds `documents: [{ id, title, type }]` to each entry sent; adding or removing a file
   queues the entry again through the existing outbox trigger.

**Moving the files Gold already has** — a `documents.move` job per association:
- Before the first run, a backup of Gold's database (or confirmation that Railway's backup is from today) — a manual
  step in the deploy checklist.
- Each journal entry with `file_data`: upload with its file name, type and the entry's date, link, record in
  `journal_entry_documents`, and check the SHA-256 Documents reports against the stored bytes. Then the same for the
  association documents. Re-running skips what has moved.
- A file Documents refuses (bytes don't match its name, a PDF with scripts) is **skipped and reported**; that entry
  keeps its `file_data` and Gold keeps showing it from there. A SHA-256 mismatch on an accepted file stops the run.
- `file_data` is **not cleared at once**: a second job, `documents.clearMoved`, run by an administrator 30 days later
  (after the files have been opened in Gold and Ledger), clears only entries whose hash matched.
- Counts and bytes before, moved, skipped and after are shown on the association's Documents card and logged.

## Integrata Ledger

1. **Key.** The administrator issues Ledger a **Read** key limited to `/SmartAppt Gold/Accounting` — Ledger never sees
   the association's other documents. It reaches Ledger through Ledger's platform API
   (`PATCH /api/platform/companies/:id/documents` with URL and key), sealed in Ledger's database. A company without a
   key shows no documents.
2. **Voucher documents.** New table `voucher_documents` (voucher id, document id, title, type, added at).
   `PUT /vouchers/external/:ref` accepts `documents` as the **full list** for that voucher (not additions): a
   documents-only change updates the table and does **not** cancel and re-enter a posted voucher (no `-R2` for a file).
   A real `-R2` takes the list sent with it.
3. **Screens.** One voucher (`/vouchers/:id`) shows `AttachmentsCard` read-only; **Open** calls
   `POST /api/app/vouchers/:id/documents/:docId/link`, which checks `vouchers.view` and that the document is on this
   voucher, then asks Documents for a 60-second link. The vouchers list shows a paper-clip count.
4. **Migration.** Vouchers already in Ledger get their documents when Gold's move job re-queues each entry it moved.
5. **Ledger's own vouchers** (when Ledger takes entries of its own): the administrator issues Ledger a second key,
   Read and write, limited to a folder of its own (`/Integrata Ledger`), and the card gets **Add**.

## Release plan

After Documents steps 1–5:

1. **Ledger** — documents key per company, `voucher_documents`, `documents` on the external PUT without re-entry, the
   voucher card and link route.
2. **Gold: connection and new files** — Integrata Documents settings with Test connection, voucher files (several per
   voucher), expenses and payments, cancel and correct, `documents` sent with each voucher; reading both places.
3. **Gold: association documents** — repository screens and the mobile apps' endpoints served from Documents.
4. **Gold: move** — `documents.move` with skip-and-report, then `documents.clearMoved`.
5. **Go live for Park Avenue** (owner's go-ahead) — workspace, folders and keys, Gold and Ledger keys set, move run,
   checked, then clear-out after 30 days.

**Tests that must pass**
- Gold without a key works exactly as today.
- Adding a file to a closed year's entry is refused; a correction carries the cancelled entry's files.
- The move job is re-runnable, skips and reports refused files, stops on a hash mismatch, and never clears `file_data`;
  `clearMoved` clears only matched entries.
- An older mobile app version still opens a bye-law after the move.
- Ledger: a documents-only change makes no `-R2`; a file removed in Gold disappears from Ledger; a document outside
  `/SmartAppt Gold/Accounting` cannot be opened; another company's document cannot be opened.

**Acceptance (Park Avenue)**
- [ ] Every voucher file opens from Gold after the move; moved + skipped = before.
- [ ] The same files open from the voucher in Ledger.
- [ ] A bill attached in Gold shows in Ledger within a minute.
- [ ] Bye-laws and minutes open in Gold's web screens and the mobile apps.
- [ ] The same files are visible to the association's administrator in Integrata Documents itself, under `/SmartAppt Gold`.

## Later

VendorGate and Quayly follow the same pattern when they move: a folder each, a key each, `AttachmentsCard` on their
screens, and their own move jobs.

## Open questions

- [ ] Does each Gold association get a Documents workspace automatically on the Connected plan, or only when it asks?
- [ ] Who creates the workspace and keys for associations — the association's administrator, or Integrata staff?
