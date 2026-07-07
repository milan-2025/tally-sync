# Building the Tally Replica — Write-Back & Feature Guide

This guide describes how to grow the current **read-only sync** app into a
two-way **Tally replica** that also *creates* data in TallyPrime (vouchers,
masters, purchases) — with dashboards, masters, accounting and purchase modules.

It is the shared build reference for this work. Read it before starting a module.

---

## 0. Decisions locked in (2026-07-07)

| Decision | Choice | Consequence |
|---|---|---|
| Source of truth | **Tally stays the master** | The app never invents accounting truth. It *queues* writes; the connector applies them to Tally; the normal sync reflects them back. No divergence. |
| Offline writes | **Queue and apply later** | Entries can be created any time; they sit as `pending` and are written when the connector next reaches Tally. Needs a durable command queue + status. |
| App's role | **Full replacement** | Users should never open Tally. Long-term this means covering every voucher/master type *and* replicating Tally's validation (balanced entries, GST, inventory, bill-wise). Big — hence phased. |
| MVP first | **Write foundation + simple vouchers** | Build the command-queue write path and Payment/Receipt/Contra/Journal first. Everything else builds on it. |

> **Reality check on "full replacement":** this is a multi-month effort, not a
> sprint. The plan below front-loads the *architecture* (which is the risky part)
> and then adds modules incrementally. Each phase is independently useful, so the
> app is valuable long before it is a complete Tally replacement.

---

## 1. How writing to Tally actually works

Tally's local XML/HTTP interface (the same `http://localhost:9000` we already
read from) accepts **`Import Data`** requests that **create or alter** masters
and vouchers. So no new Tally-side setup is needed beyond what sync already uses.

### 1.1 The security model does NOT change

Today the connector only makes **outbound** calls to the cloud; Tally's port 9000
is never exposed. Writing must preserve this. So the web app **cannot call Tally
directly**. Instead:

```
User submits a voucher in the web app
   → app saves a WriteCommand (status: pending) in the cloud DB
      → connector, on its normal poll, fetches pending commands for its company
         → connector POSTs an Import XML to local Tally (port 9000)
            → connector reports the result back to the cloud (applied / failed)
               → next read-sync pulls the new voucher back, closing the loop
```

This is the **exact same piggyback pattern** as the Resync feature we already
built (`resyncRequestedAt` on the company report). Reuse it.

### 1.2 Import XML — ledger master (example)

```xml
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY><IMPORTDATA>
  <REQUESTDESC>
   <REPORTNAME>All Masters</REPORTNAME>
   <STATICVARIABLES><SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY></STATICVARIABLES>
  </REQUESTDESC>
  <REQUESTDATA>
   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <LEDGER NAME="ABC Traders" ACTION="Create">
     <PARENT>Sundry Debtors</PARENT>
     <ISBILLWISEON>Yes</ISBILLWISEON>
     <OPENINGBALANCE>0</OPENINGBALANCE>
    </LEDGER>
   </TALLYMESSAGE>
  </REQUESTDATA>
 </IMPORTDATA></BODY>
</ENVELOPE>
```

### 1.3 Import XML — payment voucher (example)

```xml
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY><IMPORTDATA>
  <REQUESTDESC>
   <REPORTNAME>Vouchers</REPORTNAME>
   <STATICVARIABLES><SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY></STATICVARIABLES>
  </REQUESTDESC>
  <REQUESTDATA>
   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <VOUCHER VCHTYPE="Payment" ACTION="Create" OBJVIEW="Accounting Voucher View">
     <DATE>20260707</DATE>
     <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
     <NARRATION>Office rent</NARRATION>
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>Rent</LEDGERNAME>
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>   <!-- debit side -->
      <AMOUNT>-5000</AMOUNT>
     </ALLLEDGERENTRIES.LIST>
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>Cash</LEDGERNAME>
      <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>    <!-- credit side -->
      <AMOUNT>5000</AMOUNT>
     </ALLLEDGERENTRIES.LIST>
    </VOUCHER>
   </TALLYMESSAGE>
  </REQUESTDATA>
 </IMPORTDATA></BODY>
</ENVELOPE>
```

**Sign convention (verify with a throwaway test voucher before trusting it):**
in Tally XML, a debit line is `AMOUNT` **negative** with `ISDEEMEDPOSITIVE=Yes`;
a credit line is `AMOUNT` **positive** with `ISDEEMEDPOSITIVE=No`. The lines must
**sum to zero**. We proved the *read* parser against the live company; the write
sign convention must be confirmed the same way (import one voucher, then read it
back and check Dr/Cr).

### 1.4 Reading the response

Tally replies with counts. Treat anything but a clean create as a failure:

```xml
<RESPONSE>
 <CREATED>1</CREATED> <ALTERED>0</ALTERED> <IGNORED>0</IGNORED>
 <ERRORS>0</ERRORS> <EXCEPTIONS>0</EXCEPTIONS>
 <LASTVCHID>12345</LASTVCHID>
 <!-- On failure: -->
 <LINEERROR>Ledger 'Rnt' does not exist</LINEERROR>
</RESPONSE>
```

Rules: success = `ERRORS=0 AND EXCEPTIONS=0 AND (CREATED+ALTERED) >= 1`. On any
`LINEERROR`, capture the text and mark the command `failed` with that message.

### 1.5 Idempotency (critical — the connector will retry)

Because commands are queued and retried, the same command must not create two
vouchers. Two layers:

1. **Command-level ack:** each `WriteCommand` has a unique `commandId`. The
   connector records which command IDs it has applied (like `lastResyncAck`) and
   never re-applies one. Covers the normal retry case.
2. **Tally-level guard (robust):** stamp each imported voucher/master with our
   `commandId` in a UDF or the `REMOTEID` attribute. Before creating, the
   connector queries Tally for an object with that `REMOTEID`; if it already
   exists (connector applied it but crashed before ack), skip and mark applied.
   This survives connector crashes mid-apply.

### 1.6 Ordering & dependencies

- **Masters before vouchers.** A voucher referencing "ABC Traders" fails unless
  that ledger exists. Apply master-create commands before voucher commands that
  depend on them, or create-on-demand.
- Apply a company's commands **in creation order** (FIFO) so numbering and
  dependencies stay sane.

---

## 2. New data model (cloud DB)

Add these Mongo collections (all tenant-scoped via the repo layer, like today):

### `WriteCommand`
```
orgId          ObjectId   (tenant)
companyGuid    string
kind           "ledger.create" | "voucher.create" | "voucher.alter" | ...
commandId      string     (uuid, idempotency key, unique per org)
payload        object     (normalized form of the entry; NOT raw XML)
status         "pending" | "sent" | "applied" | "failed" | "canceled"
attempts       number
lastError      string?
tallyResult    { created, altered, lastVchId, guid }?
createdBy      ObjectId   (user)
createdAt, sentAt?, appliedAt?
```
- The connector builds the Import XML from `payload` (keep XML on the connector,
  not the DB, so the wire format can evolve).
- Status lifecycle: `pending → sent → applied` (happy path) or `→ failed`.

### `AuditLog`
Every write action (who created/edited/cancelled which command). Financial data
demands this.

### Permissions
Extend the existing `role` (owner/member) with explicit capabilities, e.g.
`canPostVouchers`, `canCreateMasters`, `canEditMasters`. Posting money-moving
vouchers should be gated.

---

## 3. Connector changes (the write executor)

1. **Fetch commands:** extend the existing company-report response (or add
   `GET /api/commands?companyGuid=…`) to return pending `WriteCommand`s for this
   device's company.
2. **Apply:** for each, build Import XML from `payload`, POST to `tallyUrl`,
   parse the response (§1.4), enforce idempotency (§1.5).
3. **Ack:** `POST /api/commands/ack` with `[{ commandId, status, tallyResult|error }]`.
4. **Then read-sync as usual** so the created records flow back into the app.
5. Never block the read loop on a stuck write — apply writes with their own
   try/catch and per-command status.

Reuse the offline-friendly design already in place (poll-based, retry-with-backoff,
`.sync-state.json` for local acks).

---

## 4. Web app changes

- **Forms per voucher/master** with client + server validation (§7).
- **Optimistic "pending" UI:** a submitted entry shows as *Pending → Posted* using
  the command status, mirroring the Resync "pending/online" pattern we just built.
- **Failure surfacing:** if Tally rejects (e.g. unbalanced, missing ledger), show
  the `lastError` clearly and let the user fix & resubmit.
- **Connector-offline awareness:** reuse the online/offline indicator so users
  know a pending entry is waiting on the Tally PC.

---

## 5. Feature-by-feature notes

### 5.1 Masters
| App concept | Tally reality |
|---|---|
| Customer | `LEDGER` under group **Sundry Debtors**, `ISBILLWISEON=Yes` |
| Supplier/Vendor | `LEDGER` under **Sundry Creditors**, `ISBILLWISEON=Yes` |
| Bank | `LEDGER` under **Bank Accounts** |
| Expense Head | `LEDGER` under a P&L expense group (e.g. **Indirect Expenses**) |
| Ledger (generic) | `LEDGER` under a chosen group |
| **Company** | ⚠️ **Not reliably creatable via XML.** Companies are created in the Tally UI. The app should *select* an existing company (as today), not create one. Treat "Company master" as read/select-only. |

- **Opening Balance** is a field on the ledger (`OPENINGBALANCE`), set at
  create/alter time — not a voucher.
- **Closing Balance** is **computed by Tally** — read-only, comes from the sync.
  Never "create" it.

### 5.2 Accounting vouchers
All are `Import Data` with `VOUCHERTYPENAME` + balanced `ALLLEDGERENTRIES.LIST`:

| Voucher | Debit (ISDEEMEDPOSITIVE=Yes) | Credit (No) |
|---|---|---|
| Payment | Expense/Party paid | Cash/Bank |
| Receipt | Cash/Bank | Party/Income received |
| Contra | Cash/Bank (to) | Cash/Bank (from) |
| Journal | Ledger A | Ledger B (non-cash adjustments) |
| Debit Note | Party / Purchase return | Purchase/Tax |
| Credit Note | Sales/Tax | Party / Sales return |

Party ledgers with bill-wise on also need **`BILLALLOCATIONS.LIST`** (bill name,
type New Ref/Agst Ref, amount) for outstanding to track correctly.

### 5.3 Purchase module
Most complex — it's inventory **and** accounting **and** GST:
- **Purchase Order** — order voucher (`VOUCHERTYPENAME=Purchase Order`), inventory
  entries (`ALLINVENTORYENTRIES.LIST` with stock item, qty, rate), no accounting.
- **Purchase Invoice** — `Purchase` voucher: inventory entries + ledger entries
  (supplier credited, purchase/tax debited), GST ledgers, bill allocation.
- **Purchase Return** — `Debit Note` (or Rejection Out) referencing the invoice.
- **Vendor outstanding** — derived from supplier ledger + bill-wise (needs richer
  read-sync; see §6).

### 5.4 Dashboard KPIs
| KPI | Source |
|---|---|
| Today's sale / purchase / expenses | Sum vouchers by type where date = today |
| Cash balance | Closing balance of ledgers under **Cash-in-Hand** |
| Bank balance | Closing balance of ledgers under **Bank Accounts** |
| Customer outstanding | Sundry Debtors balances (ideally bill-wise) |
| Vendor outstanding | Sundry Creditors balances (ideally bill-wise) |
| Profit/Loss summary | Income vs expense group totals (needs P&L data) |

---

## 6. Prerequisite: the READ sync must get richer

Today we sync ledgers (name/parent/balances/alterId) and basic voucher headers.
The dashboard, outstandings and P/L need more:
- **Group hierarchy** (to classify Cash/Bank/Debtors/Creditors/Income/Expense).
- **Bill-wise outstanding** per party.
- **Voucher line items** (ledger + inventory entries), not just the header.
- Optionally **stock items / godowns** for purchase/sales.

Expanding read coverage is a dependency for the Dashboard and Purchase modules —
plan it alongside them. (Remember: unique collection names, never Tally built-in
names — that bug bit us; see the connector's `tally.ts` comment.)

---

## 7. Full-replacement implications (don't skip)

To truly replace opening Tally, you must handle what Tally enforces:
- **Balanced entries** (Dr = Cr) — reject before queuing.
- **Referential integrity** — referenced ledgers/stock items must exist (create
  master-first or on demand).
- **GST** — tax ledgers, rates, HSN, place of supply, inclusive/exclusive. Large.
- **Inventory** — stock items, units, godowns, batch — for any goods invoice.
- **Voucher numbering** — let **Tally** assign numbers; don't generate them in the
  app or you'll get duplicates/conflicts with entries made directly in Tally.
- **Financial-year / period** validation.
- **Concurrency** — multiple users + entries made directly in Tally; the app must
  tolerate the world changing under it (Tally remains master, so re-sync wins).
- **Permissions & audit** (§2).

---

## 8. Phased roadmap

**Phase A — Write foundation + simple vouchers (MVP, your pick).**
`WriteCommand` model + queue, connector executor (apply + ack + idempotency),
pending/failed UI, and Payment/Receipt/Contra/Journal forms. Assume required
ledgers already exist in Tally. *This proves the entire write architecture.*

**Phase B — Masters.** Create/edit customer, supplier, bank, expense head, ledger
(company stays select-only). Wire "create ledger on demand" into voucher forms.

**Phase C — Dashboard KPIs.** Expand read-sync (groups, bill-wise, P&L) and build
the dashboard tiles.

**Phase D — Notes & balances.** Debit/Credit notes; opening balances on masters.

**Phase E — Purchase.** PO → invoice → return, inventory + GST + vendor outstanding.

**Phase F — Sales + hardening.** Sales invoices, full GST, permissions/roles,
audit, reconciliation edge cases → the "never open Tally" bar.

---

## 9. Decisions (answered 2026-07-07)

1. **GST:** *Not mandatory.* GST is **optional / per-company** — support both
   GST and non-GST companies. Detect from the company (`ISGSTON`) and only show
   tax fields when on. Don't hard-require GST anywhere. (Phase E/F.)
2. **Inventory:** *Both.* Invoices can be **goods (stock items)** or **services
   (accounting-only)**. So we DO build stock masters, but every goods flow needs
   a service-only variant too (no inventory entries).
3. **Voucher numbering:** *Auto.* Let **Tally assign numbers.** The app never
   generates voucher numbers.
4. **Users & permissions:** *Multiple staff with different rights.* Role/capability
   model is required from the start (see §2 Permissions): e.g. viewer, data-entry
   (create vouchers), manager (masters + approve), owner. Gate posting.
5. **Companies:** *A user switches across multiple companies.* This changes the
   current single-active-company model — see §9.1.
6. **Tally edition/version:** *TBD* (minor; affects a few XML quirks — confirm
   later).

### 9.1 Multi-company impact (important — differs from today)

Today the connector picks **one** active company (`resolveCompany`) and the local
`.sync-state.json` holds a **single global** `ledgerAlterId` / `voucherAlterId`.
Supporting multiple companies requires:

- **Per-company sync state.** Global watermarks are a latent bug the moment a user
  switches companies — the watermark from company A starves/oversyncs company B.
  Key the local state by `companyGuid`:
  `{ [companyGuid]: { ledgerAlterId, voucherAlterId, lastResyncAck } }`.
- **Connector loops over companies.** Sync (and later, apply write-commands) for
  every company the connector sees / is enabled, not just the active one. Write
  commands already carry `companyGuid`, so route each to its company.
- **Storage already supports it.** Ledgers/vouchers are keyed by
  `{ orgId, companyGuid, tallyGuid }`, so the cloud DB is already multi-company.
- **UI company switcher.** The dashboard needs a company selector; all reads and
  new-entry forms scope to the selected company.
- Do this refactor as **Phase A.5** (right after the write foundation, before
  masters/dashboard depend on it).

---

## 10. Risks & caveats (call these out to stakeholders)

- **Company creation** isn't XML-supported → app selects, never creates.
- **Closing balance** is read-only; **opening balance** is a master field.
- **Write sign-convention** must be verified against a live Tally before trusting.
- **"Full replacement" is a large, multi-phase build**; each phase ships value,
  but complete parity (GST + inventory + all vouchers + validation) is the long
  tail.
- Writes are **financial and irreversible-ish** — audit log, permissions, and a
  clear pending/failed UX are not optional.
```
