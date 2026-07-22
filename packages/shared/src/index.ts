/**
 * Shared types used by both the connector (apps/connector) and the web app
 * (apps/web). Keeping them here means a change to a DTO breaks the build on
 * both sides at once, so the wire format can never silently drift.
 */

/** Entity types the connector can sync. */
export type EntityType = "ledger" | "voucher" | "group";

/** A Tally company as reported by "List of Companies". Identified by GUID. */
export interface CompanyDTO {
  guid: string;
  name: string;
  startingFrom?: string;
}

/** A ledger master with its balances. `alterId` drives delta sync. */
export interface LedgerDTO {
  tallyGuid: string;
  name: string;
  parent: string;
  closingBalance: number;
  openingBalance: number;
  alterId: number;
  gstin?: string;
  state?: string;
  pan?: string;
}

/**
 * A Tally group (account group). `parent` links up the hierarchy; the flags let
 * us classify any ledger by nature: `isRevenue` = P&L (income/expense),
 * `isDeemedPositive` = debit-nature (asset/expense) vs credit-nature.
 */
export interface GroupDTO {
  tallyGuid: string;
  name: string;
  parent: string;
  isRevenue: boolean;
  isDeemedPositive: boolean;
  alterId: number;
}

/** One ledger line of a voucher. `amount` is Dr-positive (our convention). */
export interface VoucherEntry {
  ledgerName: string;
  amount: number;
  bankAllocations?: BankAllocation[];
}

/** GST Tax Breakup for a single rate bracket on a voucher */
export interface TaxBreakup {
  taxRate: number;
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
}

/** TDS Tax Breakup for a voucher */
export interface TdsBreakup {
  sectionCode: string;
  deducteePan?: string;
  taxableValue: number;
  tdsAmount: number;
  rate: number;
  ledgerName: string;
}

/** A single voucher (Day Book style). `alterId` drives delta sync. */
export interface VoucherDTO {
  tallyGuid: string;
  date: string; // ISO yyyy-mm-dd
  voucherType: string;
  voucherNumber: string;
  partyName: string;
  amount: number;
  narration: string;
  alterId: number;
  /** Ledger lines that make up the voucher (Dr positive, Cr negative). */
  entries: VoucherEntry[];
  /**
   * Tally "Optional" vouchers are provisional: they stay in the book and export like
   * any other voucher, but Tally excludes them from EVERY ledger balance. We must do
   * the same or derived balances run ahead of Tally by exactly these vouchers.
   */
  isOptional?: boolean;
  /** Cancelled vouchers likewise remain in the book but post nothing. */
  isCancelled?: boolean;
  /**
   * Order numbers this voucher was booked AGAINST (Tally order tracking: the
   * "Order No(s)" chosen while billing, from BATCHALLOCATIONS, plus the voucher's
   * Reference field). Links a bill back to its Sales/Purchase Order.
   */
  orderRefs?: string[];
  /** Tax breakups for GST returns. */
  taxBreakups?: TaxBreakup[];
  /** TDS deductions applied in this voucher. */
  tdsBreakups?: TdsBreakup[];
}

/** Discriminated union of a batch of records the connector pushes. */
export type IngestBatch =
  | { entityType: "ledger"; records: LedgerDTO[] }
  | { entityType: "voucher"; records: VoucherDTO[] }
  | { entityType: "group"; records: GroupDTO[] };

/**
 * The payload POSTed to `/api/ingest`. `tenantId` is a convenience only — the
 * server always re-derives the org from the authenticated device token and
 * ignores whatever the body claims.
 */
export interface PushPayload {
  tenantId: string;
  companyGuid: string;
  companyName: string;
  entityType: EntityType;
  records: LedgerDTO[] | VoucherDTO[] | GroupDTO[];
  /** Highest AlterID contained in this batch; advances the sync watermark. */
  maxAlterId: number;
  /**
   * Ledger pushes only. The date Tally's `OpeningBalance` figures are stated AS AT —
   * i.e. the start of the period currently loaded in Tally.
   *
   * Tally reports opening balances relative to its LOADED PERIOD, not the start of the
   * books: with FY2026-27 open it returns the balance as at 1-Apr-2026. So an opening
   * is meaningless without knowing its basis date — pair them, or a later narrow-window
   * sync silently redefines every derived balance. Sent only on a full backfill (where
   * the basis is known); omitted on delta cycles, which then must not touch openings.
   */
  openingAsOf?: string;
}

export interface IngestResponse {
  ok: boolean;
  upserted: number;
  modified: number;
  entityType: EntityType;
}

/** Shape returned by the ledgers read API. */
export interface LedgerView {
  tallyGuid: string;
  name: string;
  parent: string;
  closingBalance: number;
  openingBalance: number;
  updatedAt: string;
}

/** Shape returned by the outstandings read API. */
export interface OutstandingView {
  tallyGuid: string;
  name: string;
  parent: string;
  amount: number; // >0 receivable (Dr), <0 payable (Cr)
  updatedAt: string;
}

// --- Pairing (Phase 2) ---

/** Connector → POST /api/pairing/redeem */
export interface RedeemRequest {
  code: string;
  label?: string;
}

/** Response from a successful redeem. The raw token is returned only once. */
export interface RedeemResponse {
  deviceToken: string;
  tenantId: string;
}

/** Connector → POST /api/companies (report loaded companies). */
export interface CompaniesReportRequest {
  companies: CompanyDTO[];
}

export interface CompaniesReportResponse {
  activeCompanyGuid: string | null;
  /**
   * When set, the dashboard has requested a full resync for this connector.
   * The connector compares it to its locally-acked value; if newer, it zeroes
   * its AlterID watermarks for a one-time full reload, then records the ack so
   * it doesn't loop. ISO timestamp or null.
   */
  resyncRequestedAt: string | null;
  /**
   * When set, the dashboard has requested a Tally diagnostic. Same one-shot ack
   * pattern as `resyncRequestedAt`: the connector runs the probe, uploads the
   * report to /api/devices/diagnostics, and records the ack. ISO timestamp or null.
   */
  diagnosticRequestedAt: string | null;
}

/**
 * Live progress the connector posts during a resync so the dashboard can show a bar.
 *
 * A resync re-loads the whole book, which takes minutes on large companies. Precise
 * percentages aren't possible (Tally returns all vouchers in one response, so the
 * total is unknown until it arrives), so this is STAGE-based with live counts.
 */
export interface ResyncProgress {
  /** starting → (per company) accounts → transactions → done. */
  phase: "starting" | "accounts" | "transactions" | "done";
  /** Company currently being synced. */
  company: string;
  /** 1-based index of `company` within this resync, and the total. */
  companyIndex: number;
  companyCount: number;
  /** Running totals pushed so far, for the text under the bar. */
  ledgers: number;
  vouchers: number;
  /** Overall 0..1 fraction the connector computes, for a simple determinate bar. */
  fraction: number;
  updatedAt: string;
}

// --- Write-back / command queue (Phase A) ---

/** The vouchers the app can create (all balanced ledger entries). */
export type VoucherKind =
  | "Payment"
  | "Receipt"
  | "Contra"
  | "Journal"
  | "Debit Note"
  | "Credit Note"
  | "Purchase"
  | "Sales";

export interface BankAllocation {
  date: string;           
  instrumentDate: string; 
  instrumentNumber: string; 
  transactionType: string;  
  paymentFavouring?: string;
  amount: number;
  bankersDate?: string; 
}

/** One ledger line of a voucher, in a neutral (non-Tally) form. */
export interface VoucherLineInput {
  ledgerName: string;
  drCr: "dr" | "cr";
  amount: number; // always positive; drCr carries the direction
  bankAllocations?: BankAllocation[];
}

/** One inventory line of an item invoice (goods with quantity). */
export interface VoucherItemInput {
  stockItem: string;
  quantity: number;
  rate: number;
  amount: number; // quantity * rate (taxable value, always positive)
}

/** Normalized voucher the app queues; the connector turns this into Tally XML. */
export interface WriteVoucherPayload {
  tallyGuid?: string; // required for Alter
  voucherNumber?: string;
  voucherKind: VoucherKind;
  date: string; // ISO yyyy-mm-dd
  narration?: string;
  /** Ledger entries (party + tax). For item invoices these are party + GST only. */
  lines: VoucherLineInput[];
  /**
   * Item-invoice mode (Purchase/Sales only). When present, the connector builds
   * an inventory invoice: each item posts to `itemLedger` via an inventory entry.
   * Item invoicing requires a licensed Tally with Item-Invoice mode enabled.
   */
  items?: VoucherItemInput[];
  itemLedger?: string; // accounting ledger for the goods (Purchase/Sales A/c)
  unit?: string; // unit of measure for the items (e.g. "Pcs")
  tdsBreakups?: TdsBreakup[];
}

/** Which kind of master a ledger-create represents (drives the Tally group). */
export type MasterKind = "customer" | "supplier" | "bank" | "expense" | "ledger";

/** Normalized master (a Tally ledger under a group) the app queues. */
export interface WriteLedgerPayload {
  masterKind: MasterKind;
  name: string;
  parent: string; // Tally group, e.g. "Sundry Debtors"
  billwise?: boolean;
  openingBalance?: number; // signed: > 0 Dr, < 0 Cr; omitted/0 = none
  pan?: string;
}

export type WriteCommandKind = "voucher.create" | "voucher.alter" | "ledger.create";
export type WriteCommandStatus =
  | "pending"
  | "applied"
  | "failed"
  | "canceled";

interface WriteCommandBase {
  commandId: string;
  companyGuid: string;
  companyName: string;
}

/** A queued write, as the connector receives it (discriminated by `kind`). */
export type WriteCommandDTO =
  | (WriteCommandBase & { kind: "voucher.create"; payload: WriteVoucherPayload })
  | (WriteCommandBase & { kind: "voucher.alter"; payload: WriteVoucherPayload })
  | (WriteCommandBase & { kind: "ledger.create"; payload: WriteLedgerPayload });

/** Result of applying one command into Tally (connector → server). */
export interface CommandAckItem {
  commandId: string;
  status: "applied" | "failed";
  tally?: { created: number; altered: number; lastVchId?: string };
  error?: string;
}

/** Connector → POST /api/commands/ack */
export interface CommandsAckRequest {
  acks: CommandAckItem[];
}

/** Server → connector: GET /api/commands (pending work for this device's org). */
export interface PendingCommandsResponse {
  commands: WriteCommandDTO[];
}

/** Dashboard → POST /api/commands/vouchers (create a voucher command). */
export interface CreateVoucherRequest {
  companyGuid: string;
  payload: WriteVoucherPayload;
}

/** Dashboard → POST /api/commands/ledgers (create a master/ledger command). */
export interface CreateLedgerRequest {
  companyGuid: string;
  payload: WriteLedgerPayload;
}

/** Overview KPIs for the dashboard home. */
export interface OverviewSummary {
  cash: number;
  bank: number;
  cashAndBank: number;
  totalReceivables: number;
  totalPayables: number;
  /** Activity within the selected period (defaults to today when unfiltered).
   * Sales/purchases from voucher totals; expenses from line items hitting
   * expense-nature ledgers. */
  periodSales: number;
  periodPurchases: number;
  periodExpenses: number;
  /** Profit & Loss. Unfiltered: from income/expense ledger balances (Tally's
   * snapshot). Filtered: from postings movement within the period. */
  income: number;
  expense: number;
  profitLoss: number;
  ledgerCount: number;
  voucherCount: number;
  lastSyncedAt: string | null;
  topReceivables: OutstandingView[];
  topPayables: OutstandingView[];
  /** True when a date range was applied, so balances are derived "as at" `asOf`
   * rather than read from Tally's live snapshot. Drives the UI labelling. */
  dateFiltered: boolean;
  /** ISO date the balances are stated as at (null = live snapshot / "now"). */
  asOf: string | null;
}

/** One ledger whose derived balance disagrees with Tally's — shown for diagnosis. */
export interface LedgerMismatch {
  name: string;
  parent: string;
  /** openingBalance + Σ(our vouchers) */
  derived: number;
  /** What Tally reports. */
  tallyClosing: number;
  /** derived − tallyClosing. */
  diff: number;
}

/** Why derived figures are unavailable, with enough detail to find the cause. */
export interface ReconciliationDiagnostics {
  reason: string;
  /** Worst-first; may be truncated for display. */
  mismatches: LedgerMismatch[];
  /** Voucher lines pointing at ledgers that no longer exist (e.g. renamed). */
  orphanLedgerNames: string[];
  /** Total ledgers checked, for "16 of 168" context. */
  ledgerCount: number;
}

/**
 * Result of `getOverview`. A discriminated union so the date-filtered path CANNOT
 * render figures we haven't proven: when our postings don't reconcile with Tally
 * the caller gets `blocked` (with diagnostics) instead of numbers. Fail closed by
 * construction — see `reconcileBalances`.
 */
export type OverviewResult =
  | { status: "ok"; summary: OverviewSummary }
  | ({ status: "blocked" } & ReconciliationDiagnostics);
