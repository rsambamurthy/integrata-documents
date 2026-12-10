# Integrata Documents — product specification

Version 3.2 · 10 Dec 2026 · Sambamurthy R

Integrata Documents is a document management product in its own right: a company signs up, keeps its files in folders,
controls who sees them, finds them again, and keeps every version and every action on record. It works on its own,
with no other Integrata product. Other products (SmartAppt Gold, Integrata Ledger, later VendorGate, Quayly and others)
can connect to it through its public API, the same way an outside system would. How those products connect is in a
separate document, *Connecting products to Integrata Documents*.

## Before you build (for the build session)

- **Repo:** its own repo, created by the owner (server in `server/`, screens in `web/`), like every other
  Integrata product. It imports the kits (`@integrata/ui`, `@integrata/server-kit`, `@integrata/api-kit`) by pinned
  release commit and never copies from another product.
- **Read first:** `integrata-platform/STANDARD.md` and `GLOSSARY.md`. The standard, not any product, decides how this
  product is built; where the standard is silent, ask the owner.
- **Storage is done:** `@integrata/server-kit` 0.10.0 has file storage (`createStorage`, `checkUpload`, `sniffType`,
  `scanBuffer`, drivers for local disk, S3-compatible buckets and Azure). Use it; add anything missing to the kit first.
- **How the work is delivered:** a branch and a pull request per step in the release plan; the owner merges. Wait for
  CI to pass before asking for a merge. Nothing is deployed without the owner's go-ahead. Secrets go only into Railway
  variables, never into chat or PRs.

## Purpose and scope

**Who it is for.** Small and mid-sized companies and associations in India (and later the GCC) that keep bills,
contracts, statements, minutes and photos in email, WhatsApp and shared drives, and cannot find the right version
or prove who changed what.

**Release 1 delivers**

1. Sign-up, sign-in (Sign in with Integrata, or email and password with two-step), workspaces, users and roles.
2. Folders, upload (many files at once, drag and drop), preview, download, versions, rename and move, delete and restore.
3. Folder access: who can see and change each folder.
4. Finding files: browse, search by title, file name, type, folder, date and who added it; recent; deleted.
5. Document types, set per workspace.
6. Activity on every document and a full audit log.
7. Storage use against the plan's quota; virus scan of every file; nightly backup to a second bucket.
8. A public API with workspace API keys limited to a folder, signed events, and OpenAPI.
9. Administration and a platform console, as in every Integrata product.

**Not in release 1:** links shared with people outside the workspace, full-text search inside files (and reading
scans), e-signature, approval workflows on documents, a desktop sync app, mobile apps, and AI. Each is listed under
"Later" with what release 1 leaves ready for it.

![How Integrata Documents fits](integrata-documents-overview.png)

People use Documents through its screens; other products and outside systems use its public API with a key. Nobody
else touches the database or the storage bucket.

## Principles

- **A product of its own.** Its own repo, database, bucket, deployment, sign-up and plans. It knows nothing about any
  other product; a connected product is just a holder of an API key, like an ERP would be.
- **Products connect through the API, never the bucket.** No other system holds bucket credentials or reads the database.
- **Import the standard, never copy it.** Storage, security, jobs, logs, errors, sign-in, API keys and webhooks come
  from the kits; screens from `@integrata/ui`.
- **One id, forever.** A document's id (`doc_…`) never changes and is what other systems store. Its folder and name
  can change without breaking anything.
- **Files are never edited.** A change is a new version; earlier versions stay readable. A deletion is a soft delete
  with a reason; a document under a legal hold cannot be deleted.
- **Least sharing.** A person sees a folder only if their roles or a grant allow it; an API key sees only the folder
  it was issued for.
- **Stack:** the standard's — TypeScript strict, Express through server-kit, PostgreSQL with Drizzle and versioned
  migrations, zod on every input, pg-boss jobs, pino logs, React 18 + Vite with `@integrata/ui`, vitest + Playwright,
  Dockerfile on Railway with `/api/health`, safe with 2+ replicas.

## Words

New words go into GLOSSARY.md before any screen uses them.

| Screen word | Code | Meaning |
| --- | --- | --- |
| Workspace | `tenant` | One customer company's Documents account (standard word) |
| Folder | `folder` | A place for documents inside a workspace; folders hold folders |
| Document | `document` | One file and what is known about it: title, type, folder, who added it, from where. Has a permanent id |
| Version | `version` | The file's bytes at one time. Uploading again adds a version; the newest is current |
| Document type | `documentType` | The kind of document (Invoice, Contract, Minutes…), from the workspace's list |
| Linked record | `attachment` | A record in another system the document belongs to, e.g. "SmartAppt Gold · Payment voucher PV-2026-27-0042" |
| Legal hold | `legalHold` | A stop on deleting a document, with a reason, until lifted |
| Connected product | `apiKey` | Another product or system holding an API key for this workspace |

Statuses: documents `ACTIVE` / `DELETED`; versions `CLEAN` / `PENDING` / `INFECTED` / `SKIPPED` (scan); keys
`ACTIVE` / `REVOKED`; workspaces `ACTIVE` / `SUSPENDED`.

## Screens

Built from `@integrata/ui` (AppFrame, Table + Pager, Modal, Badge, Empty, HistoryCard…). Product accent: amber
`#b45309` (not yet taken; add it to STANDARD.md §2.2).

**Sidebar** (work first, then Reports, then Administration):

| Group | Items |
| --- | --- |
| Work | **Documents** (folder browser) · **Search** · **Recent** · **Deleted** |
| Reports | **Storage use** · **Activity** |
| Administration | Users · Roles · Folder access · Document types · Connected products · Integrations (webhooks) · Retention and holds · Workspace · Sign-in · Billing · Audit |

**Documents (folder browser)**
- Breadcrumb of the current folder; folders first, then documents in a server-paged table: name, type, size, added by,
  added on, versions, linked records (paper-clip count).
- **Upload**: button or drag and drop, many files at once, each checked as it goes (type, size, scan); a document type
  is asked once for the batch and can be changed per file.
- **New folder**, **Rename**, **Move** (pick a folder), **Delete** (with a reason) on rows the person may change.
- A file already in the workspace (same SHA-256) is flagged before it is stored: *"This file is already here as
  Accounts/2026-27/tneb-bill.pdf"* with **Open it** or **Keep both**.

**Document page**
- Preview: PDF and images inline; Word, Excel, CSV and HEIC show details with **Download**.
- Details: title, type, folder, file name, size, added by and from where (a person, or a connected product).
- **Versions**: list with who and when; **Upload new version**; open any earlier version.
- **Linked records**: each record in another system the document belongs to, with that system's label and its link
  back (supplied by the system when it linked the document).
- **History**: every view link, download, rename, move, version, delete, restore and hold (`HistoryCard`).
- Actions by permission: Rename, Move, Change type, Delete with reason, Place or lift legal hold.

**Search** — one box (title and file name) with filters: folder (and below), type, added between, added by, linked to
a system, has a legal hold. Results in a paged table; only what the person may see.

**Recent** — documents the person added or opened in the last 30 days. **Deleted** — soft-deleted documents the
person may restore, with who deleted them, when and why; **Restore** puts a document back in its folder (adding
" (2)" to the name if that name has been taken meanwhile).

**Reports** — *Storage use*: total against quota, by folder and by type, the largest files. *Activity*: uploads,
opens, deletes by week and by person or connected product; Excel download (text cells only).

**Administration**
- *Users*, *Roles*, *Sign-in*, *Workspace* (name, logo, colour), *Billing*, *Audit*: as every Integrata product.
- *Folder access*: the folders that are restricted and who may see or change each (see Access).
- *Document types*: the workspace's list, with the built-in defaults (Invoice, Payment proof, Receipt, Contract,
  Statement, Minutes, Policy, Photo, Other); a type in use can be hidden but not removed.
- *Connected products*: API keys — name, level (Read or Read and write), folder it is limited to, last used,
  **Revoke**; the key is shown once when created.
- *Integrations*: webhook endpoints, the events each receives, deliveries with retries and **Resend** (the api-kit's).
- *Retention and holds*: how long documents and the audit log are kept (see Retention), the documents whose period has
  ended, and the list of documents on legal hold.

**Languages.** English in release 1; screens go through the kit's `t()` so Arabic can follow for GCC customers.

## Access

**Roles and permissions** (`area.action`, one catalogue in `server/src/lib/permissions.ts` through the kit's
`definePermissions`):

| Permission | Allows |
| --- | --- |
| `documents.view` | See folders and documents the person has access to; open and download |
| `documents.upload` | Add documents and new versions |
| `documents.edit` | Rename, move, change type, link and unlink records |
| `documents.delete` | Delete with a reason; `documents.restore` brings back |
| `folders.manage` | Create, rename, move and delete folders; set folder access |
| `holds.manage` | Place and lift legal holds |
| `reports.view` | Storage use and Activity |
| `audit.view` | The audit log |
| `admin.users` · `admin.roles` · `admin.integrations` · `admin.workspace` · `billing.manage` | Administration pages |

Built-in roles: **Administrator** (everything), **Document manager** (view, upload, edit, delete, restore, folders,
reports), **Contributor** (view, upload, edit), **Viewer** (view), **Auditor** (view, reports, audit — read-only).

**Folder access.** By default everyone with `documents.view` sees every folder. A folder can be **restricted**: then
only the roles and people listed on it see it (View) or change it (Edit), and its subfolders inherit that unless they
are restricted themselves. Workspace administrators always see every folder (decided 10 Dec 2026), and every look is audited.
Checks happen on the server for every list, search, link and API call; a document the person may not see is 404,
never 403.

**Connected products (API keys).** `dm_` + 40 random characters, stored as SHA-256, shown once, revocable, named,
`last_used_at` kept. Each key has a level — **Read** or **Read and write** — and a **folder** it is limited to (the
whole workspace only if the administrator chooses so). A key sees nothing outside its folder: those documents are 404.
A read key gets `READ_ONLY_KEY` on any write. The calling system sends the person on whose behalf it acts (`ref`,
`name`), so the history names a person.

## Data model

PostgreSQL, shared tables with `tenant_id` (standard §3.2). Files themselves live only in the bucket.

| Table | Columns that matter | Rules |
| --- | --- | --- |
| `tenants` | id, name, slug, plan_code, billing_period (MONTH / YEAR), renews_on, overrides (price, storage, people), status, integrata_org_id, settings | Standard workspace table |
| `plans` | code, name, monthly_price, yearly_price, currency, people_included, storage_bytes, extra_person_price, extra_10gb_price, trial_days, features, on_sign_up, updated_by, updated_at | Edited in the platform console; seeded with the table under Plans and prices |
| `users`, `roles`, `user_roles`, `sessions` | as the standard | Sign in with Integrata, password + two-step |
| `folders` | id, tenant_id, parent_id, name, path (kept in step), restricted, created_by, created_at, deleted_at | Name unique among live siblings; moving a folder updates its descendants' paths in one transaction |
| `folder_access` | folder_id, role_id or user_id, level VIEW / EDIT | Only on restricted folders |
| `documents` | id (`doc_` + ULID), tenant_id, folder_id, name, title, type_code, current_version, legal_hold, hold_reason, deleted_at, deleted_reason, created_by (user or key + person ref + name), created_at | Name unique among live documents in a folder |
| `versions` | id, document_id, number, storage_key, size_bytes, mime_type (sniffed), sha256, file_name, scan_status, backed_up_at, created_by, created_at | Never changed after the scan result |
| `attachments` | id, document_id, system (`gold`, `ledger`, `erp`…), record_type, record_ref, label, url, created_by, created_at, removed_at | Unique on document + system + record type + record ref |
| `document_types` | tenant_id, code (UPPER_SNAKE), label, hidden, keep_years (null = the workspace default) | Built-in defaults seeded per workspace |
| `api_keys` | id, tenant_id, name, prefix, sha256, level READ / WRITE, folder_id (null = whole workspace), last_used_at, revoked_at | Never returned after creation |
| `audit_log` | id, tenant_id, at, actor (user, or key + person ref), action, document_id, folder_id, detail | Append-only (no UPDATE or DELETE grant for the app's database role); kept for the workspace's audit retention (8 years unless changed), removed only by the `retention.sweep` job |
| `webhook_endpoints`, `webhook_deliveries` | the api-kit's | Delivery log under Administration → Integrations |
| `api_idempotency` | the kit's | 24 hours |

**Which version is served.** The newest version whose scan status is `CLEAN` or `SKIPPED`. If the newest version is
still `PENDING`, asking for the current version answers `SCAN_PENDING`; an older version is served only when asked for
by number. `INFECTED` is never served.

**Duplicates.** The same SHA-256 already in the workspace (among live documents) is offered back instead of storing the
bytes twice; on the API it returns the existing document (`200`, `duplicate: true`) and still adds any link asked for,
unless the caller sends `newCopy=true`.

## Storage, names and limits

- Files go to a private Railway bucket through the kit's S3 driver; moving to AWS S3 or Cloudflare R2 is a change of
  settings, not code. Railway buckets cost $0.015 per GB-month, with free requests and egress.
- **Storage key and name are separate.** The bucket key is `<tenant id>/<yyyy>/<mm>/<document id>/v<n>` and is never
  built from names people type. Renaming or moving changes rows, never the bucket.
- **Names.** Folder and document names: at most 200 characters, letters and digits of any language (Tamil, Arabic…),
  space and `- _ . ( ) & ,`; no `/`, `\`, control characters, leading dots or trailing spaces; at most 12 folder
  levels. A taken name gets " (2)" before the extension. Names are compared without regard to case.

| Limit (release 1) | Value |
| --- | --- |
| File size | 25 MB |
| File types | PDF, PNG, JPEG, WebP, HEIC, Word .docx, Excel .xlsx, CSV — recognised from the bytes; a file whose bytes don't match is refused; macro-enabled Office files and PDFs with scripts are refused |
| Quota | by plan (see Plans); 80 % and 100 % alert the workspace's administrators; over quota, uploads are refused (`QUOTA_EXCEEDED`), everything else works |
| Uploads | 60 a minute per person or key, counted in Postgres so it holds across replicas (the kit's `rateLimit` is in memory today: add a Postgres-backed store to the kit first) |
| Open link life | 60 seconds; `inline` for PDF and images, `attachment` for the rest; served with the sniffed type |

**Virus scan (from day one, decided 10 Dec 2026).** A ClamAV service (`clamav`, the official image) runs beside the
app. Each version is `PENDING` until a `documents.scan` job clears it; `INFECTED` is never served and alerts the
workspace and the platform. Set `ConcurrentDatabaseReload no` in clamd so signature updates don't double its memory.
Running cost: ClamAV itself is free; on Railway it is about 1.2–1.5 GB of memory, roughly $13–20 a month. If the
scanner is down, uploads still succeed and wait as `PENDING` (they open once scanned); `SKIPPED` is only for
development and on-premises installs without a scanner.

**Backups.** Railway buckets have no snapshots, versioning or object lock. A `documents.backup` job copies every
version whose `backed_up_at` is empty to a **second bucket**, then sets `backed_up_at`, so a missed night catches up.
Bucket keys are never overwritten, so the copy is a plain add. The database has Railway's daily backups. A restore
drill (one workspace, one folder) is part of acceptance.

*Initial phase (decided 10 Dec 2026):* the second bucket is another Railway bucket (`documents-backup`, same $0.015
per GB-month). It protects against a file deleted by mistake or by a fault in the app, but not against a problem at
Railway's storage provider itself. Moving it to another provider (Cloudflare R2) later is a change of the `BACKUP_S3_*`
variables and one full copy — no code change.

## Public API

`/api/v1` with the standard's shapes: camelCase JSON, UPPER_SNAKE statuses, ISO 8601 UTC dates, `page` / `pageSize`
(max 200) + `total`, `?since=` for polling, `Idempotency-Key` on every write, errors `{error, code, details}` (at most
20), OpenAPI 3.1 from the zod schemas at `/api/v1/openapi.json`. Every path is limited to the key's folder.

| Method and path | Level | What it does |
| --- | --- | --- |
| `POST /documents` | WRITE | Upload (multipart: `file`, `folder` path or id, `name`?, `title`?, `type`, `link`?, `actingFor`). Missing folders on the path are created. Same file already there → the existing document, `duplicate: true` |
| `GET /documents` | READ | List: `folder` (and below), `type`, `linkedTo` (`system:recordType:ref`), `q`, `since`, `deleted` |
| `GET /documents/:id` | READ | Metadata, versions, linked records |
| `POST /documents/:id/link` | READ | A 60-second open link for the current (or `?version=n`) version; audited |
| `POST /documents/:id/versions` | WRITE | Upload a new version |
| `PATCH /documents/:id` | WRITE | Rename, move (`folder`), change `type`, `title` |
| `POST /documents/:id/attachments` | WRITE | Link to a record (`system`, `recordType`, `recordRef`, `label`, `url`); `DELETE …/attachments/:attachmentId` unlinks |
| `DELETE /documents/:id` | WRITE | Soft delete with `reason`; `LEGAL_HOLD` when held. `POST /documents/:id/restore` |
| `GET /folders?path=/Accounts` | READ | Folders and documents one level under a path |
| `POST /folders` | WRITE | Create a folder (and any missing parents) |
| `GET /workspace` | READ | Name, the key's folder, usage against quota |

Error codes: `NOT_FOUND`, `TYPE_NOT_ALLOWED`, `TOO_LARGE`, `QUOTA_EXCEEDED`, `NAME_INVALID`, `LEGAL_HOLD`, `INFECTED`,
`SCAN_PENDING`, `READ_ONLY_KEY`, `WORKSPACE_SUSPENDED`, `RATE_LIMITED`.

**Client in the kit.** `documentsClient(url, key)` in `@integrata/api-kit` (`upload`, `addVersion`, `list`, `get`,
`link`, `attach`, `detach`, `rename`, `move`, `remove`, `restore`, `folder`, `workspace`; typed results, retries and
`Idempotency-Key` built in) and the `DocumentData` contract, so any system calling Documents writes no client of its own.

## Events

Signed webhooks with the standard's envelope and headers (`product: "documents"`, `tenant`: the workspace id), sent
from the api-kit's webhook pieces; endpoints are added under Administration → Integrations, each with the events it
wants and, optionally, a folder it is limited to.

Events: `document.added`, `document.version_added`, `document.renamed`, `document.moved`, `document.linked`,
`document.unlinked`, `document.deleted`, `document.restored`, `document.infected`, `workspace.quota_warning`.
`data` carries the document's id, folder, name, title, type, current version, size and linked records — never the
file or an open link. Everything is also readable with `GET /documents?since=…`.

## Plans and prices

Priced **per workspace**, not per person — simpler for small companies and associations, where many people only look.
Prices exclude GST (18 %). Yearly = 10 months' price (two months free). The **platform console** can change every
number below without a release (see Platform console).

| Plan | Price a month | Yearly | People included | Storage | Extra person | Extra 10 GB | Includes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Trial | Free for 30 days | — | 5 | 2 GB | — | — | Everything in Standard |
| Connected | ₹299 | ₹2,990 | 5 | 5 GB | ₹99 | ₹99 | Everything in Standard; for a workspace used mainly through another Integrata product (can be set to ₹0 for a customer) |
| Standard | ₹999 | ₹9,990 | 10 | 25 GB | ₹99 | ₹99 | All of release 1 except legal holds and SSO |
| Business | ₹2,999 | ₹29,990 | 25 | 100 GB | ₹149 | ₹99 | + legal holds, SSO / SCIM, Auditor role, priority support |

How these compare: Zoho WorkDrive is about ₹140–550 per person a month (minimum 3 people) with far more storage;
ten people on its Team plan cost about ₹2,750 a month. Documents competes on control rather than space: versions,
restricted folders, the audit log, retention, legal holds and linked records in other systems. What it costs us per
workspace: storage and its backup about ₹2.5 per GB a month; the ClamAV service is a fixed cost shared by all
workspaces.

Plan features in one list (`server/src/lib/features.ts`); a missing feature is hidden, not disabled. Retention settings
are on every plan (they are the workspace administrator's to set); legal holds are Business.

**Paying, first phase.** Integrata invoices manually (bank transfer or UPI) and records the plan in the platform
console. Online payment and one invoice per company across Integrata products come later through the Integrata account
service (standard §5.1); the plan table is built so that move is a change of who sends the invoice, not of the plans.

## Platform console and operations

- **Platform console** (`/platform`, platform staff only): workspaces, plan and quota, suspend and resume, sign-up
  alerts (the kit's `newTenantAlert`), data export and erasure, the bucket and backup status.
- **Plans in the platform console.** Plans are rows (`plans` table), not code: name, monthly and yearly price,
  currency, people included, storage, extra-person and extra-storage prices, trial days, features (from the feature
  list), shown on the sign-up page or not. Platform staff edit them under Platform → Plans; every change is audited.
  A price change applies to new subscriptions and to existing ones **at their next renewal**, never mid-period.
  A workspace can carry its own overrides (price, storage, people) for a special deal — shown on the workspace's
  platform page and on its invoice.
- **Privacy (DPDP Act 2023).** Export: all of a workspace's documents and its audit log as a .zip, built by a job, link
  by email. Erasure: after the workspace ends, its files are deleted from both buckets and its rows removed, except the
  audit log, which is kept for the workspace's audit retention.

## Retention (decided 10 Dec 2026)

Every workspace keeps documents and its audit log for **8 years** unless its administrator changes it.

- **Who sets it.** The workspace administrator, under Administration → Retention and holds (`admin.workspace`). One
  workspace default for documents, an optional period per document type, and the audit log's period. Allowed: 1 to 10
  years. Lowering a period asks for a reason, warns that Indian law often needs 8 years for books of account (Companies
  Act s.128, Income-tax Act), and is written to the audit log.
- **What it means for a document.** The period runs from the document's date (its last version). Before it ends, a
  document can be soft-deleted but never erased. After it ends, nothing is deleted on its own: the document appears in
  *Retention ended* for the administrator to erase or keep. A workspace may switch on **automatic erasure** after the
  period instead. A document on legal hold is never erased.
- **Soft-deleted documents** stay restorable until their period ends, then follow the same rule.
- **Erasing** removes the file from both buckets and keeps a tombstone row (id, name, who erased it, when, why) in the
  audit log.
- **The audit log** is removed only when older than its period, by the nightly `retention.sweep` job.
- **Railway:** service `integrata-documents` (Dockerfile, `/api/health` = database + bucket, not naming it), Railway
  Postgres with daily backups, buckets `documents` and `documents-backup`, ClamAV service `clamav` (private network only). Variables: `DATABASE_URL`,
  `STORAGE_DRIVER=s3`, `S3_*`, `BACKUP_S3_*`, `SCAN_PROVIDER`, `CLAMAV_*`, `INTEGRATA_ISSUER` / `_CLIENT_ID` /
  `_CLIENT_SECRET`, `SECRETS_KEY`, `PLATFORM_ALERT_EMAILS`, `PUBLIC_URL`.
- **Jobs (pg-boss):** `documents.scan`, `documents.backup` (01:30 IST, catches up), `retention.sweep` (02:30 IST),
  `workspaces.usage` (hourly quota figures and alerts), `webhooks.deliver` / `webhooks.sweep`, `exports.build`, `api.idempotencySweep`.
- **Alerts** to `PLATFORM_ALERT_EMAILS`: an infected file, a failed backup, the scanner down for 15 minutes, a workspace at 100 %.

## Release plan

Each step is one pull request with tests; nothing is deployed until the owner says go.

1. **Storage in the kit** — done: `@integrata/server-kit` 0.10.0 (integrata-platform#25).
2. **Product skeleton** — the repo, sign-up and sign-in (Integrata + password + two-step), workspaces, users, roles and
   permissions, the AppFrame with Administration, platform console, `/api/health`, CI (tests, build, browser tests,
   `integrata-audit`), Dockerfile.
3. **Documents** — folders, upload (many, drag and drop), virus scan job, preview and download by 60-second link,
   versions, rename and move, delete and restore, duplicates, document types, history and audit.
4. **Finding and access** — search, recent, deleted; folder access (restricted folders); reports.
5. **Public API** — API keys limited to a folder, `/api/v1` with OpenAPI and idempotency, events; `documentsClient` and
   `DocumentData` in `@integrata/api-kit` (kit release).
6. **Running it** — quota and alerts, backup job and the restore drill, plans and prices in the platform console,
   retention and legal holds, export and erasure.
7. **Deploy** (with the owner's go-ahead) — Railway service, Postgres, both buckets, ClamAV, variables; a first real workspace.

**Tests that must pass**
- A person without access to a restricted folder gets 404 for its documents in lists, search, links and the API; so
  does a key limited to another folder; a read key gets `READ_ONLY_KEY` on every write.
- A file whose bytes don't match its type is refused; 25 MB + 1 byte is refused; quota is enforced; a PDF with
  scripts and a macro Office file are refused.
- An open link expires after 60 seconds; every link and download is in the audit log with the person.
- The same file twice offers the existing document; an `Idempotency-Key` replay returns the first answer.
- Rename and move keep the id and the bucket key; moving a folder moves everything under it; delete under legal hold
  is refused; restore onto a taken name adds " (2)".
- A `PENDING` newest version answers `SCAN_PENDING`; `INFECTED` is never served under any version number.
- The backup job copies every version once, catches up after a missed night, and a file restores from the backup.
- Two replicas: each job runs once; the upload rate limit holds across both.
- A plan's price change in the platform console reaches a subscription only at its renewal; a workspace override wins.
- Retention: a document inside its period cannot be erased; lowering a period needs a reason and is audited; held
  documents are never erased; the audit log is swept only past its period.

**Acceptance**
- [ ] A new company signs up, invites two people, and makes folders.
- [ ] Forty files dropped at once arrive with their types; a duplicate is flagged.
- [ ] A restricted folder is invisible to a Viewer and visible to the Document manager.
- [ ] A file is found by name and by type within a second on 10,000 documents.
- [ ] A second version is uploaded; the first still opens; history names both people.
- [ ] A deleted file is restored; a held file cannot be deleted.
- [ ] An API key limited to one folder can upload there and gets 404 outside it.
- [ ] Last night's backup holds every version, and one file is restored from it.

## Later (not in release 1)

| Feature | What release 1 leaves ready |
| --- | --- |
| Links for people outside the workspace (expiry, password, view-only) | Open links already go through one audited route |
| Full-text search and reading scans (OCR) | Versions are immutable, so text can be extracted once per version by a job |
| AI (summaries, filing suggestions) | Would follow the standard's privacy rules (least data, `leaks()`, what the AI saw stored) |
| Approval of documents, e-signature | Versions and history are in place |
| Large uploads straight to the bucket | The kit's `checkUpload` checks a file by key after upload |
| Desktop sync, mobile apps | The public API covers everything the screens do |
| Arabic screens | Screens go through `t()` |

## Decisions (10 Dec 2026)

- Prices: set (Plans and prices), per workspace, editable by platform staff in the platform console.
- Repo: its own repo, created by the owner.
- Virus scan: ClamAV from day one.
- Backup: from the start, to a second Railway bucket; another provider (Cloudflare R2) later.
- Retention: 8 years for documents and the audit log by default; each workspace administrator can change it (1–10 years).
- Workspace administrators always see every folder.

## Open questions

- [ ] Repo name (the owner is creating it).
