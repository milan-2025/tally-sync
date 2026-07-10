# Building the Standalone Version — Tally-Independent Accounting

This guide describes how to turn the current **Tally-coupled replica** into a
**fully standalone accounting product** that has *no connector and no dependency
on Tally at all*. The app becomes its own accounting engine and system of record.
Existing Tally users are onboarded once via a **Tally XML file upload** (no
connector, ever).

This is the working spec for the `without-tally` branch. Read it before starting
a phase. It mirrors the structure of `TALLY-WRITEBACK-GUIDE.md`.

---

## 0. Decisions locked in (2026-07-10)

| Decision | Choice | Consequence |
|---|---|---|
| Source of truth | **The app is the master** | The app owns accounting truth: it computes and stores authoritative balances from postings. No Tally, no sync-back. |
| Tally connection | **None. Removed entirely** | No connector app, no `localhost:9000`, no command queue, no pairing, no ingest. Writes go straight to the DB. |
| Onboarding existing Tally users | **One-time Tally XML *file upload* only** | User exports Masters + Day Book from Tally to `.xml` and uploads it. Reuses the existing XML parser. No connector run. |
| New users | **Start fresh** | A seeded default chart of accounts; begin entering data immediately. |
| Balance model | **Immutable postings → derive balances on read** | `balance = openingBalance + Σ(voucher entries)`. Classic general-ledger design; always correct. Denormalize later for speed. |
| Voucher edits | **Editable with full audit trail; locked after period close** | SMB-friendly. Reversal-only is stricter than these users need. |
| Financial year | **Explicit FY entity (Apr–Mar); numbering + opening balances scoped to it** | Required for correct multi-year books + Indian statutory. |
| Voucher numbering | **The app assigns numbers** | Tally used to. Now a per-company, per-type, per-FY atomic sequence. |

> **The core shift:** today Tally is the *engine* and the app is a mirror
> ([statements.ts](apps/web/lib/repo/statements.ts) reads `Ledger.closingBalance`
> that Tally computed). Standalone, the app *is* the engine. Three things Tally
> did that the app must now own: **balances**, **voucher numbers**, and the
> **chart of accounts** (`isRevenue` / `isDeemedPositive` group flags).

---

## 1. What we KEEP, REPOINT, and REMOVE

### Keep (already standalone-friendly)
- `Voucher` model with `entries[]` (ledger + Dr-positive amount) — this *is* the
  authoritative posting record. `taxBreakups` / `tdsBreakups` already present.
- `Ledger`, `AuditLog`, `WriteCommand`→(retired), auth, tenant/repo layer.
- The **group nature classifier** [groups.ts](apps/web/lib/repo/groups.ts) — its
  logic is portable; it only needs *our* groups feeding it the same two flags.
- All read/report repos (`statements.ts`, `reports.ts`, `banking.ts`) — they just
  switch their balance *source*.
- The Tally XML parser in [transform.ts](apps/connector/src/transform.ts) — moved
  into the web app to power the file importer.

### Repoint
- Every write form (vouchers, masters, purchase, sales, expenses, banking) stops
  posting to `/api/commands/*` and instead calls the new **posting service**
  (writes straight to the DB).
- Reports/dashboard/outstandings stop reading synced `closingBalance` and read
  **computed** balances.
- The classifier + masters form read from the new app-owned `Group` model instead
  of `TallyGroup`.

### Remove (Phase 5, once nothing depends on them)
- The entire `apps/connector` package.
- `/api/commands/*`, `/api/pairing/*`, `/api/ingest`, `/api/companies` (connector
  report), `/api/devices/*` (resync/revoke).
- The `/connectors` dashboard page, pairing UI, resync, device model.
- Tally-only fields/flags: `deviceToken`, `alterId`, `resyncRequestedAt`,
  `companyGuid` → renamed to an app-owned `bookId`.

---

## 2. The accounting engine (new core)

### 2.1 Postings are the truth
The `Voucher.entries[]` array is the general ledger. A ledger's balance is:

```
balance(ledger) = ledger.openingBalance
                + Σ entry.amount   for every voucher entry where entry.ledgerName == ledger.name
```

(Amounts are Dr-positive / Cr-negative, our existing convention.)

### 2.2 The posting service — the single write path
`apps/web/lib/repo/postings.ts` exposes ONE function all writes go through:

```ts
postVoucher(tenant, bookId, payload): Promise<{ ok, voucherId } | { ok:false, error }>
```
It must, atomically:
1. **Validate double-entry** — Σ(dr) === Σ(cr) (reuse the check already in
   [api/commands/vouchers/route.ts](apps/web/app/api/commands/vouchers/route.ts)).
2. **Validate referential integrity** — every `ledgerName` exists in this book.
3. **Assign a voucher number** (§2.3).
4. **Insert** the `Voucher` (+ entries, tax/tds breakups) — no queue, no
   `pending` state. It's posted immediately.
5. **Audit** via `writeAudit()`.
6. (Optional, later) update a denormalized `Ledger.closingBalance` for speed.

### 2.3 Voucher numbering
`VoucherNumberSeries { bookId, financialYearId, voucherType, lastNumber }`.
Assign with an atomic `findOneAndUpdate($inc: lastNumber)`. Format e.g.
`PAY/2025-26/0001`. Never reuse or leave silent gaps.

### 2.4 Balances on read
Add `computeLedgerBalances(bookId)` — a single Mongo aggregation that unwinds
`Voucher.entries`, groups by `ledgerName`, sums, and adds each ledger's opening
balance. Point Trial Balance / P&L / Balance Sheet / Outstandings / Dashboard at
this instead of the synced `closingBalance`. **Acceptance gate: Trial Balance Dr
total === Cr total, always.**

---

## 3. Chart of accounts & masters (app-owned)

### 3.1 Group model + default CoA
New `Group { bookId, name, parent, isRevenue, isDeemedPositive }`. On new-company
creation, **seed the standard Indian chart of accounts** — Tally's ~28 primary
groups (Cash-in-Hand, Bank Accounts, Sundry Debtors/Creditors, Sales/Purchase
Accounts, Direct/Indirect Income & Expenses, Duties & Taxes, Capital Account,
Fixed Assets, …) with the correct `isRevenue`/`isDeemedPositive` flags so the
classifier ([groups.ts](apps/web/lib/repo/groups.ts)) keeps working unchanged.

### 3.2 Ledgers
Create/edit ledgers directly (name, group, opening balance signed Dr+/Cr−,
GSTIN/PAN, bill-wise). The existing masters form posts to a new
`/api/masters` route → posting service, no command queue.

---

## 4. Companies (books) & financial year

- **Book/Company** is now *app-created*, not a Tally company. Repurpose the
  `TallyCompany` collection as `Book { orgId, name, fyStartMonth, isActive }`;
  `companyGuid` → an app-generated `bookId`. The existing `CompanySwitcher` UI and
  `getActiveCompany` keep working.
- **FinancialYear { bookId, startDate, endDate, status }.** Vouchers, numbering,
  and opening balances are scoped to a year.
- **Year-end carry-forward:** balance-sheet ledgers roll their closing into next
  year's opening; P&L nets into Capital/Reserves.
- **Period lock:** closing a month/year blocks back-dated posting.

---

## 5. Tally XML file-upload importer (one-time onboarding — NO connector)

The *only* migration path. The user exports from Tally to a file and uploads it.

### 5.1 How the user exports from Tally (document this in-app)
- **Masters:** Gateway of Tally → Export (Alt+E) → *Masters* → format **XML** →
  gives `Master.xml` (groups + ledgers with opening/closing balances).
- **Transactions:** Display → **Day Book** (set period to "since beginning") →
  Export → format **XML** → gives `DayBook.xml` (vouchers with ledger entries).

### 5.2 Parsing — reuse what we already have
Move the pure parsing functions from [transform.ts](apps/connector/src/transform.ts)
(`extractRows`, `transformGroups`, `transformLedgers`, `transformVouchers`,
`toBalance`, `tallyDateToISO`, …) into a shared module
(`apps/web/lib/tally-import/`). Add `fast-xml-parser` to the web app (already a
connector dep). `extractRows` walks the whole tree for `LEDGER`/`GROUP`/`VOUCHER`
tags, so it tolerates both export XML shapes with no changes.

### 5.3 The import flow (`/onboarding/import`)
1. Upload `Master.xml` (and optionally `DayBook.xml`).
2. Parse → **preview**: N groups, N ledgers, N vouchers, total Dr/Cr. Show
   warnings (unbalanced vouchers, missing ledgers) before committing — these are
   non-technical users.
3. On confirm:
   - Create `Group`s and `Ledger`s.
   - **Snapshot Tally's closing balances → the book's opening balances** for the
     cutover financial year. (This is the make-or-break step; it must tie out to
     Tally's Trial Balance on the cutover date.)
   - Import historical vouchers as postings (optional — a user may prefer to start
     with opening balances only and no history).
4. Done. There is no ongoing sync — the app owns the data from here.

Also offer a **"Start fresh"** path (skip import → seeded CoA only).

---

## 6. Remove the connector & Tally plumbing (safe once §2–5 land)

Delete `apps/connector`, the command-queue/pairing/ingest/devices routes, the
`/connectors` page, and the Tally-only model fields (§1 Remove). Clean the nav.
Update `package.json` workspaces. This is a deletion-heavy phase — do it only
after every write form and every report reads from the engine, so nothing breaks.

---

## 7. Parity unlocked + hardening

Now that the app owns the engine, the things **Tally's Educational license
blocked** become buildable:
- **Item / inventory invoices** + stock valuation (were blocked by Tally F11 mode).
- **GST returns** (GSTR-1/3B) fully from the app's own per-invoice tax model
  (`taxBreakups` already exists).
- **TDS** end-to-end.
- **Any date, any voucher** — no 1st/2nd/last-day Educational restriction.

Hardening (non-negotiable once you're the only copy of the books):
- Immutable audit trail on every posting (extend `AuditLog`).
- Referential integrity (can't delete a ledger with postings), controlled
  edits / reversals, numbering concurrency.
- **Real backups of the app DB** — critical, not optional.
- Nightly integrity assertion (Trial Balance must balance).

---

## 8. Phased roadmap

**Phase 0 — Setup.** Lock the §0 decisions. Add config; inventory everything to be
removed (§1). Keep the app working; don't delete yet.

**Phase 1 — Accounting engine + direct writes (make-or-break).** `postVoucher()`
service, `computeLedgerBalances()`, repoint all write forms off `/api/commands/*`
and all reports off synced `closingBalance`.
*Acceptance:* create a voucher in-app → Trial Balance still balances, instantly,
with the connector switched off.

**Phase 2 — Chart of accounts + masters.** `Group` model + seeded Indian CoA on
company creation; classifier repointed; ledgers/groups created directly.
*Acceptance:* a brand-new org has a working CoA and can add ledgers, zero Tally.

**Phase 3 — Books, financial year, numbering, opening balances.** App-created
book/company; FY entity; numbering series; opening balances + year carry-forward;
period lock. *Acceptance:* correct books across two FYs with a clean year-end.

**Phase 4 — Tally XML file-upload importer.** Shared parser; `/onboarding/import`
with preview → commit as opening balances (+ optional history); "start fresh"
path. *Acceptance:* an exported Tally book uploads and ties out to Tally's Trial
Balance on the cutover date.

**Phase 5 — Remove the connector & Tally plumbing.** Delete `apps/connector`,
command/pairing/ingest/devices routes, `/connectors` page, Tally-only fields.
*Acceptance:* repo builds and runs with no connector code and no dead routes.

**Phase 6 — Parity unlocked + hardening.** Item invoices, GST returns, TDS,
any-date; then integrity/audit/backups/reversals/period-close.

**Critical path:** Phase 1 (balance-engine correctness) and Phase 4 (opening-balance
snapshot tying out to Tally). Phases 2–3 can partly overlap; Phase 6 items are
parallelizable once 1–5 are solid.

---

## 9. Risks & caveats (call these out)

- **You now own accounting correctness.** A sign/rounding bug in the engine
  silently corrupts real books. Phase 1 needs tests, not vibes.
- **Opening-balance snapshot is the migration's crux.** If it doesn't tie out to
  Tally's Trial Balance on the cutover date, every downstream number is wrong.
- **You are the only copy of the data.** Backups and audit move from "nice" to
  "mandatory".
- **CA / statutory interoperability is gone** unless you later add a *Tally
  export* bridge (out of scope for this version by decision, but the parser and
  the connector's import-XML builders make it a small future add if a customer's
  auditor demands it).
- **Feature parity is a long tail** (inventory, full GST returns, TDS) — each
  ships value independently, but "complete Tally parity" is Phase 6+ work.
