# Standalone App — Status & Handoff

> Where the **`without-tally`** branch stands and what's left. Cold-start briefing:
> read this + `STANDALONE-GUIDE.md` before continuing. Last updated 2026-07-10.

---

## 1. The goal (what changed)

We pivoted from a **Tally replica** (app mirrors Tally; a Windows connector syncs
both ways) to a **fully standalone cloud accounting product** with **no connector
and no dependency on Tally**. The app is now its own accounting engine and system
of record. Existing Tally users are onboarded **once** via a **Tally XML file
upload** (no connector, ever). New users start on a seeded chart of accounts.

Full plan: `STANDALONE-GUIDE.md`. This doc = current status against it.

**Everything below is on branch `without-tally` and is NOT committed** — it's in
the working tree. Nothing has been run against a live DB yet (build-verified only).

---

## 2. Architecture now (how it works with no Tally)

The app **derives everything from postings + dates**. There is no synced
`closingBalance` and no per-year opening-balance store — it's all computed.

- **Write path:** form → `POST /api/commands/*` → **`postVoucher()`** /
  **`createLedger()`** (in `lib/repo/postings.ts` / `lib/repo/masters.ts`) → writes
  straight to Mongo. No queue, no `pending`. `postVoucher` validates double-entry,
  checks ledgers exist, resolves the voucher's financial year (rejects a closed
  one), assigns a number (`PAY/2025-26/0001`), inserts.
- **Balances:** `computeLedgerBalances(tenant, book, asOf?)` = `openingBalance +
  Σ(entries dated ≤ asOf)`. `computePeriodMovements(start, end)` = activity within
  a year. Carry-forward is **implicit** (a year's closing at a date = next year's
  opening at that date) — no per-year opening model needed.
- **Reads:** all reports go through `lib/repo/statements.ts` + `reports.ts`, which
  use the computed balances above, scoped by the selected financial year.
- **Onboarding:** `lib/tally-import/` (parser copied from the old connector) +
  `lib/repo/tally-import.ts`, driven by the `/import-tally` page.

**Data model** (`lib/web/lib/models/index.ts`): `Organization`, `User`,
`TallyCompany` (= a "book"), `TallyGroup` (= app's chart-of-accounts store),
`Ledger`, `Voucher` (postings live in `entries[]`), `Counter` (numbering),
`FinancialYear`, `AuditLog`, `BankStatementRow`. (Tally-era `Device`,
`PairingCode`, `WriteCommand`, `SyncState` were deleted in Phase 5.)

---

## 3. DONE — Phases 1–5 (build-verified: `tsc` + `next build` green)

| Phase | What shipped | Key files |
|---|---|---|
| **1 — Engine + direct writes** | App computes its own balances; posts vouchers directly. All voucher forms (vouchers/purchase/sales/expenses) post via `postVoucher`; reports read computed balances. | `lib/repo/postings.ts`, `/api/commands/vouchers`, `reports.ts`, `statements.ts` |
| **2 — Chart of accounts + masters** | Create a company → seeds standard **28-group Indian CoA**; add ledgers directly. | `lib/repo/masters.ts` (`DEFAULT_CHART_OF_ACCOUNTS`, `createCompany`, `createLedger`), `/companies` page, `/api/companies/create`, `/api/commands/ledgers` |
| **3 — Financial years** | Per-year voucher numbering + **period lock** (close a year → blocks posting into it). | `FinancialYear` model, `lib/repo/financial-years.ts`, `/financial-years` page, `/api/financial-years/*` |
| **4 — Tally XML importer** | Onboard existing books via file upload (Masters + Day Book XML). Preview → import; cutover-snapshot or full-history mode. | `lib/tally-import/{transform,parse}.ts`, `lib/repo/tally-import.ts`, `/import-tally`, `/api/import/tally` |
| **5 — Remove connector** | Deleted `apps/connector` + all pairing/ingest/command-queue/devices routes, `/connectors` page, dead repos/models, connector CI. | (deletions) |
| **+ Per-year reporting** | Every statement/register has a **financial-year selector**; P&L shows just that year, Balance Sheet as-at year-end, books carry the correct opening in. | `computePeriodMovements`, `getReportContext`, `components/reports/fy-filter.tsx`, all 10 report pages |

**Testable end-to-end today, zero Tally:** Companies → create → Masters → add
ledgers → Vouchers → post → Reports (pick a year) / Dashboard.

---

## 4. Deferred decisions (intentional, with reasons)

- **`companyGuid` → `bookId` rename** — skipped. Huge cross-cutting rename, zero
  user value, real risk. Field/model names (`companyGuid`, `tallyGuid`,
  `alterId`, `TallyCompany`, `TallyGroup`) kept as harmless legacy.
- **Per-FY opening-balance model** — NOT needed. Per-year views are correct via
  date ranges (§2). The only thing this leaves out is a *formal* year-end "close
  the books" posting (zero P&L into Capital) — see Phase 6.

---

## 5. LEFT — Phase 6 (the real remaining work)

### A. Item / inventory invoices
Currently **rejected** with a clear message (`/api/commands/vouchers` blocks
`items[]`). Needs a stock-item/unit model + valuation (FIFO/avg), then allow
inventory vouchers through `postVoucher`. Medium–large.

### B. GST returns — GSTR-1 & GSTR-3B  ⚠️ known gap
Pages exist (`/reports/gstr1`, `/reports/gstr3b`) and read `Voucher.taxBreakups`.
**But app-created Purchase/Sales vouchers post GST as plain tax-ledger lines and
do NOT persist a per-invoice `taxBreakups` array** (GSTIN / HSN / place-of-supply
/ rate split). So GST returns only populate from *imported* Tally vouchers that
already had breakups. To make returns real for app-entered invoices: capture and
store `taxBreakups` (+ party GSTIN, HSN, place of supply) at post time. Large.

### C. TDS
`/reports/tds` reads `Voucher.tdsBreakups`; the expenses form sets some TDS
metadata. Same shape of gap as GST — needs a complete per-entry TDS model
(section, PAN, rate, threshold) to file (26Q etc.). Large.

### D. Hardening (important now that the app is the ONLY copy of the books)
- **Real backups** of the Mongo data (was "nice-to-have" under Tally; now
  critical). The `/backup` page exports JSON per company — extend to scheduled/full.
- **Referential integrity** — block deleting a ledger/group that has postings.
- **Edit / reversal controls** — vouchers are currently insert-only; add
  controlled edit or reversal entries, respecting period locks.
- **Formal year-end close** — optional posting that nets P&L into Capital and
  locks the year (pairs with the existing period-lock).
- **Nightly integrity check** — assert Trial Balance always balances.

---

## 6. Loose ends / things to know

- **Empty `apps/connector/` dir** — contents deleted in Phase 5, but the folder
  couldn't be removed (a process handle held it). Git ignores empty dirs, so it
  vanishes on commit; or delete it manually after a reboot.
- **Not committed, not run live** — build passes, but no end-to-end test against a
  real Mongo yet. Recommend a smoke test before Phase 6.
- **Dashboard & Outstandings are "as of now"** (all-time live position) by design;
  only the *reports* are year-scoped.
- **Minor stale copy** — Balance Sheet footer still says "synced Tally group
  hierarchy"; a couple of comments mention pairing. Cosmetic.
- **Daily-report cron** (`/api/cron/daily-report`) emails via Brevo — still wired;
  needs `BREVO_API_KEY` + `CRON_SECRET`.

---

## 7. Conventions & gotchas (do not relearn)

- **Balances are Dr-positive / Cr-negative.** A balanced voucher's `entries[]`
  amounts sum to 0. Income/expense: income is Cr (negative), flipped positive for
  display.
- **Groups drive classification.** `lib/repo/groups.ts` `natureOf()` walks the
  parent chain using `isRevenue` / `isDeemedPositive`. The seeded CoA sets these;
  imported Tally groups bring their own. Names must match roots exactly
  (`Cash-in-Hand`, `Bank Accounts`, `Sundry Debtors/Creditors`, `Bank OD A/c`).
- **App assigns voucher numbers** per book + type + FY via the `Counter` model.
- **Financial year** = Indian Apr–Mar; auto-provisions for any date; selectable
  years derive from the voucher date span (`listReportPeriods`).
- **`TallyGroup` is reused as the app's group store** (didn't rename). Import
  upserts groups/ledgers **by name** so they merge with the seeded CoA.
- **Item invoices** work only once Phase 6.A lands; they're blocked at the API.

---

## 8. How to run / test

```
# from repo root
npm run seed -w apps/web         # creates dev org + user (owner@dev.local / password123)
npm run dev:web                  # http://localhost:3000
```
Then: log in → **Companies** → create → **Masters** → add a few ledgers →
**Vouchers** → post → **Reports** → pick a financial year. Or **Import from Tally**
to load an existing book from an XML export.

Verify (from `apps/web`): `npx tsc --noEmit` and `npx next build` should both pass.

---

## 9. Recommended next step

Smoke-test §8 against a real Mongo, then pick a Phase 6 item. **GST returns (B)**
is likely highest business value but needs the per-invoice tax model first —
scope that before building. **Hardening (D)** — at least backups + referential
integrity — is worth doing early since the app now holds the only copy of the
books.
