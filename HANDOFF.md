# Tally Sync — Engineering Handoff

> Purpose: a cold-start briefing so another model/engineer can continue this project without prior context. Read this top-to-bottom before writing code. Last updated 2026-07-09.

---

## 1. What this project is

**Tally Sync** is a SaaS that acts as a **two-way replica of TallyPrime** (Indian accounting software). A local Windows **connector** reads data out of Tally and pushes writes back into it; a cloud **web app** shows dashboards and lets users create accounting data that gets written into Tally.

- **Tally stays the master / source of truth.** The app never holds independent accounting truth. It *queues writes*; the connector applies them to Tally; the next read-sync reflects them back.
- **Goal:** full replacement — end users never need to open Tally themselves.
- **End users are non-technical.** Zero-terminal flows, strong perceived-performance expectations. No CLI steps in any user-facing path.

### Monorepo layout
- `packages/shared` — shared TypeScript types (e.g. `WriteCommandDTO` discriminated union).
- `apps/web` — **Next.js 15 App Router**, deployed on **Vercel** (Vercel root dir = `apps/web`). MongoDB Atlas + Mongoose. Auth.js v5 (NextAuth) JWT sessions.
- `apps/connector` — Node/TypeScript Windows service. Talks to Tally over **XML/HTTP on `localhost:9000`**. Shipped as a self-contained `.exe` (Node SEA) + Inno Setup installer + auto-start scheduled task, published by GitHub Actions on `v*` git tags.

### Deploy model — IMPORTANT
- **Web-only change → `git push origin main`.** Vercel auto-deploys. No version tag needed.
- **Connector change → git version tag `vX.Y.Z`.** GitHub Actions builds the exe. Check existing tags with `git tag --sort=-v:refname` and use the next free number (the user sometimes pre-creates tags — never reuse one).
- User works directly on `main`.

---

## 2. Conventions & hard-won gotchas (do not relearn these)

1. **Commit messages MUST end with:**
   ```
   Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
   ```
2. **Balance sign convention.** App convention = **Dr positive / Cr negative**. Tally native = **Dr negative / Cr positive** (opposite). `toBalance()` in the connector's `transform.ts` inverts on read (closing/opening balance only, NOT alterId). On write, `openingBalance` is inverted in `ledgerImportRequest`. Voucher `AMOUNT`: **Dr = negative**, credit = positive; a balanced voucher's amounts sum to zero.
3. **Voucher sign for import:** debit line = `ISDEEMEDPOSITIVE=Yes` + negative `AMOUNT`; credit line = `ISDEEMEDPOSITIVE=No` + positive `AMOUNT`. Confirmed correct against Tally's own stored vouchers.
4. **Voucher date format = `YYYYMMDD`** (canonical, all versions). Do NOT use `D-MMM-YYYY`.
5. **Tally EDUCATIONAL MODE restrictions** (the test company runs on an Educational license):
   - Vouchers can only be dated the **1st, 2nd, or last day of a month**. A licensed Tally accepts any date.
   - **Item-Invoice mode (F11) can't be enabled** → item/inventory invoices fail with diagnostic-free `EXCEPTIONS=1`. Accounting-only invoices work fine. Item invoices are shipped with a graceful fallback message ("Tally is in Educational mode / enable Item-Invoice (F11)"); they work on a licensed Tally.
   - Company creation is NOT possible via XML at all (undocumented base-currency-symbol block) — companies must be made in Tally's UI, then synced in.
6. **XML escaping:** unescaped `&` (e.g. ledger "Duties & Taxes") → Tally "Unknown Request, cannot be processed". The connector's `escapeXml` handles it; only raw test scripts must write `Duties &amp; Taxes`.
7. **Collection FETCH:** custom collection names must not collide with Tally built-ins or the FETCH is silently ignored (empty guid/alterId → 400). See memory `reference-tally-collection-fetch`.
8. **AlterID watermarks:** delta-sync uses per-company alterId watermarks in the connector's `.sync-state.json`. A poisoned watermark can freeze sync; there's a self-healing guard. See memory `reference-tally-alterid-watermarks`.
9. **Ledger create = every master.** Customer/supplier/bank/expense-head are all just Tally ledgers under a group. One `ledger.create` command covers all; duplicate name ALTERs (no dup created).
10. **Multi-company:** everything is scoped by `companyGuid`. Connector loops over all loaded companies, each with its own watermark. Web reads go through `getActiveCompany(orgId)` + a `CompanySwitcher`.
11. **Test company:** `TEST_DIGIMILES` (GST-enabled, Educational license). It has leftover test junk (`ZZ*`, `ZZSIGN_*`, `ZZFIX_*`, `ZZP_*`, `TestDebtor/Creditor_*`, `Pcs`/`Box` units, stray stock/GST items) — ignore or clean up.

---

## 3. Architecture of the write path

```
Web UI (form) → POST /api/commands/* (session, balance-validated)
   → WriteCommand queued in Mongo (status: pending)
   → connector GET /api/commands (device auth) polls, applies via Tally Import Data XML @ localhost:9000
   → connector POST /api/commands/ack → status: posted | failed
```
- Idempotency: per-command `commandId`, connector keeps a local `.commands-applied.json` set.
- `WriteCommandDTO` is a **discriminated union**: `voucher.create` | `ledger.create`.
- Masters before vouchers. Tally auto-assigns voucher numbers (never generate them in the app).
- Connector's `runImport` handles both voucher + ledger; runs before read-sync in `runCycle`.

### Read path
- Connector Export Collection XML → transform → Mongo, keyed by companyGuid + alterId deltas.
- Synced entities: **ledgers** (with signed balances), **groups** (hierarchy: `IsRevenue`, `IsDeemedPositive`, `Parent` chain to "Primary"), **vouchers** (with `entries[]` = AllLedgerEntries, ledgerName + Dr-positive amount).
- **Group classifier** `lib/repo/groups.ts`: `natureOf(groupName)` walks the parent chain → nature bucket: `cash | bank | receivable | payable | income | expense | asset | liability`. Handles custom sub-groups. This is the backbone of all reports/dashboards.

---

## 4. What's already SHIPPED (do not rebuild)

**Core accounting loop — all writing into Tally:**
- **Vouchers** — Payment / Receipt / Contra / Journal / Debit Note / Credit Note. `/vouchers` page + `voucher-form.tsx`, live balance validation, pending/posted/failed list.
- **Masters** — `/masters` page + `master-form.tsx`; type presets → group + billwise; signed opening balance.
- **Purchase** — `/purchase`, supplier-centric; purchase/expense/tax lines; invoice or return (Debit Note); shows vendor outstanding + recent purchases.
- **Sales** — `/sales`, customer-centric mirror of Purchase; invoice or return (Credit Note).
- **GST on invoices** — `lib/gst.ts` (CGST/SGST intra vs IGST inter from taxable+rate), `components/gst-section.tsx` (rate 5/12/18/28 + inter-state toggle). Tax lines follow item Dr/Cr; party settled with grand total; always balances. GST tax ledgers must pre-exist (create via Masters).
- **Item/inventory invoices** — shipped with graceful Educational-mode fallback (works on licensed Tally). `items[]` + `itemLedger` + `unit` on the voucher payload; "By amount / By item" toggle.
- **Expenses module** (2026-07-09) — `/expenses` page + form, category presets (office/internet/electricity/travel/petty cash/reimbursement) → Payment voucher (Dr expense +GST, Cr paid-from).

**Dashboards & reads:**
- **Overview dashboard** — Cash + Bank split tiles, Today's Sales/Purchases, Today's Expenses (real attribution via expense-nature ledgers in today's vouchers), Profit/Loss.
- **Ledgers, Outstandings** — multi-company, sign-correct, classified via group hierarchy.

**Reports module** (2026-07-09) — `lib/repo/statements.ts` + `/reports` index + **7 pages**:
Trial Balance, Profit & Loss, Balance Sheet, Sales Report, Purchase Report, Expense Report, Outstanding Report. Shared components: `ReportShell`, `StatementPanel`, `VoucherReportTable`. Pure read-layer over synced data (no connector change). All pages `export const dynamic = "force-dynamic"`, gate at capability `view`.

**Platform:**
- **Permissions** — `lib/permissions.ts` capability model (view/post/manage/admin); roles owner/manager/staff/viewer (legacy member=staff). `requireCapability()` guards every write route. Nav filtered by cap.
- **Audit log** — `AuditLog` model + `writeAudit()` on every mutation; manager-visible `/audit`.
- **Team management** — `/team` (owner) adds teammates + changes roles.
- **Sidebar** — collapsible (icon rail, localStorage) + scrollable.

---

## 5. REMAINING TASKS (the actual work to hand off)

Ordered roughly easy → hard. Each is independent unless noted.

### A. Remaining reports (easy–medium; pure read-layer, no connector change)
Follow the exact pattern of the existing report pages (see §6). Add data functions to `apps/web/lib/repo/statements.ts` and pages under `apps/web/app/(dashboard)/reports/<name>/page.tsx`, plus cards on the reports index.
- **Cash Book** — all vouchers touching cash-nature ledgers, running balance. Filter `voucher.entries` where ledger nature = `cash`.
- **Bank Book** — same for bank-nature ledgers. Optionally per-bank (one book per bank ledger).
- **Ledger statement (per-ledger)** — pick a ledger → chronological entries from `voucher.entries` where `ledgerName` matches, with running balance and opening. This is the classic Tally "Ledger" drill-down. Add a ledger picker (route param or query).
- **GST Report** — summarise output tax (Sales) vs input tax (Purchase) from tax-ledger lines over a period → net GST payable. Reads existing GST tax-ledger entries; no new model.

### B. Import / Export (medium)
- **PDF Export** — "Download PDF" on each report. Cleanest: a print-friendly route + client `window.print()`, OR server-side render. Keep it dependency-light. Bolts onto existing report pages.
- **Excel Export** — "Download Excel" on reports/lists. Use a lightweight lib (e.g. `xlsx`/`exceljs`) in a server route returning a `.xlsx` stream. Report data already exists in `statements.ts`.
- **Excel Import** — upload `.xlsx` of vouchers/ledgers → parse → create `WriteCommand`s via existing `/api/commands/*`. Must validate + show a preview before queueing (non-technical users). Reuse existing balance validation.

### C. Daily Auto-Report (medium; scheduling)
A once-a-day KPI digest containing: Today's Sale, Today's Purchase, Today's Expenses, Cash balance, Bank balance, Customer Outstanding, Vendor Outstanding, Today's Profit, Pending Payments, Pending Collections.
- **All numbers already computable** from `getOverview` + `listOutstandings` + `statements.ts`. The work is: (1) assemble a digest data function, (2) render it (a `/reports/daily` page + optional email), (3) schedule it. Consider a Vercel Cron route (`app/api/cron/daily-report`) hitting per-org. Email delivery TBD (no mail provider wired yet — confirm with user).

### D. Daily Backup (medium; scheduling + connector)
- Options: (1) **connector-side** — Tally supports export of company data; connector triggers a scheduled export/copy of the company file or a full data export to a backup folder. (2) **cloud-side** — a scheduled Mongo snapshot/export of the org's synced data. Clarify with user which "backup" they mean (Tally company file vs cloud replica). Connector-side backup = connector change → version tag.

### E. GST Returns — GSTR-1 & GSTR-3B (LARGE)
- Needs a **per-invoice tax model**: currently GST is computed at post time but not persisted per-invoice with GSTIN/HSN/place-of-supply/rate breakup. To file returns you must capture and store, per sales/purchase invoice: party GSTIN, invoice no/date, taxable value, rate, CGST/SGST/IGST amounts, HSN/SAC, place of supply.
- **GSTR-1** = outward supplies summary (B2B/B2C, rate-wise). **GSTR-3B** = summary of outward + input tax credit → net payable.
- Likely needs enriched voucher sync (pull GST fields from Tally vouchers) + a new schema + report/export (often JSON/Excel in the government-portal format). Scope carefully with user first.

### F. TDS — Entry + Reports (LARGE)
- Needs a **TDS model**: section codes, deductee (PAN), rate, threshold, TDS amount, on which expense/purchase. TDS entry = a voucher with a TDS-payable ledger line + tracking metadata. Reports = TDS deducted per party/section per period (feeds Form 26Q etc.).
- New schema + entry form + reports. Confirm which TDS sections/forms the client needs.

### G. Banking (LARGEST, standalone)
- **Bank Reconciliation (BRS)** — match synced bank-ledger entries against a bank statement; mark cleared/uncleared; reconciliation date. Needs statement import first.
- **Bank Statement Import** — upload bank statement (CSV/Excel/PDF) → parse → match to existing vouchers or create new ones. Parsing varies per bank; start with CSV/Excel.
- **Cheque Entry / Online payment entry** — payment vouchers with instrument metadata (cheque no/date, transaction ref). Mostly extends the voucher form with bank-instrument fields.

---

## 6. Code patterns to copy (so new work matches the codebase)

**Every report page** follows this shape (`apps/web/app/(dashboard)/reports/<name>/page.tsx`):
```tsx
import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { <reportFn> } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { StatementPanel } from "@/components/reports/statement-panel"; // or VoucherReportTable

export const dynamic = "force-dynamic";

export default async function <Name>Page() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const d = active
    ? await <reportFn>(tenant.orgId, active.companyGuid)
    : { rows: [], total: 0 };
  return (
    <ReportShell title="<Title>" subtitle={active ? active.companyName : "No active company"}>
      <StatementPanel title="…" rows={d.rows} total={d.total} totalLabel="…" />
    </ReportShell>
  );
}
```

**Data layer** lives in `apps/web/lib/repo/statements.ts`. Existing functions: `trialBalance`, `profitAndLoss`, `balanceSheet`, `expenseReport`, `voucherReport(tenantId, companyGuid, types[])`. Types exported: `AmountRow = {name, parent, amount}`, `VoucherReportRow`, `TrialBalanceRow`. Outstandings come from `@/lib/repo/reports` (`listOutstandings`), a separate pre-existing repo.

**Classifier:** import nature buckets from `lib/repo/groups.ts` — use `natureOf()`/the classified-ledger helper rather than hard-coding group names. Custom sub-groups must classify correctly.

**Write route:** new writes go through `POST /api/commands/*`, must be balance-validated server-side, must `writeAudit()`, and must `requireCapability("post")` (or higher). Never bypass the command queue to touch Tally from the web app.

**Permissions:** reports/reads gate at `view`; posting at `post`; resync/revoke/pairing at `manage`; team/admin at `admin`.

---

## 7. Recommended next step

The **Daily Auto-Report** (§C) and **remaining reports + Excel/PDF export** (§A, §B) are the highest value-per-effort and reuse everything already built. The heavy standalone builds (GST returns §E, TDS §F, Banking §G) should each be scoped with the user before starting — they need new persisted data models and, in several cases, enriched Tally sync (a connector change → version tag).

**Before any connector change:** run `git tag --sort=-v:refname`, pick the next free `vX.Y.Z`, and remember GitHub Actions builds the exe on tag push. Web-only changes just `git push origin main`.
