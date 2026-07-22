import mongoose, { Schema, model, models, type Model } from "mongoose";

/**
 * Mongoose models. Every business document carries `orgId`; tenant isolation is
 * enforced by the repo layer (lib/repo/*), never by the database.
 *
 * The `models.X || model(...)` guard prevents "OverwriteModelError" during
 * Next.js hot reload, where this module can be evaluated more than once.
 */

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------
export interface OrganizationDoc {
  _id: mongoose.Types.ObjectId;
  name: string;
  createdAt: Date;
}

const OrganizationSchema = new Schema<OrganizationDoc>({
  name: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

export const Organization: Model<OrganizationDoc> =
  (models.Organization as Model<OrganizationDoc>) ||
  model<OrganizationDoc>("Organization", OrganizationSchema, "organizations");

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------
export interface UserDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  email: string;
  name?: string;
  passwordHash: string;
  role: "owner" | "manager" | "staff" | "viewer" | "member";
  createdAt: Date;
}

const UserSchema = new Schema<UserDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String },
  passwordHash: { type: String, required: true },
  role: {
    type: String,
    enum: ["owner", "manager", "staff", "viewer", "member"],
    default: "owner",
  },
  createdAt: { type: Date, default: Date.now },
});

export const User: Model<UserDoc> =
  (models.User as Model<UserDoc>) ||
  model<UserDoc>("User", UserSchema, "users");

// ---------------------------------------------------------------------------
// Device (Phase 1 stores the dev token hash; Phase 2 adds pairing)
// ---------------------------------------------------------------------------
export interface DeviceDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  deviceTokenHash: string;
  label: string;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
  /** Set when the dashboard requests a full resync; the connector acts on it once. */
  resyncRequestedAt: Date | null;
  /** Live progress the connector posts during a resync (stage + counts). */
  resyncProgress: unknown | null;
  /** Set when the connector finishes a requested resync — drives "Completed ✓". */
  resyncCompletedAt: Date | null;
  /**
   * Set when the dashboard requests a Tally diagnostic. Same one-shot pattern as
   * resync: the connector notices it's newer than its acked value, runs the probe
   * against Tally, uploads the report, and records the ack. Lets a non-technical
   * user run the diagnostic from the dashboard instead of a terminal.
   */
  diagnosticRequestedAt: Date | null;
  /** The connector's last uploaded diagnostic (plain text, shown in the UI). */
  diagnosticReport: string | null;
  diagnosticAt: Date | null;
  createdAt: Date;
}

const DeviceSchema = new Schema<DeviceDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
  deviceTokenHash: { type: String, required: true, unique: true },
  label: { type: String, default: "Connector" },
  lastSeenAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
  resyncRequestedAt: { type: Date, default: null },
  resyncProgress: { type: Schema.Types.Mixed, default: null },
  resyncCompletedAt: { type: Date, default: null },
  diagnosticRequestedAt: { type: Date, default: null },
  diagnosticReport: { type: String, default: null },
  diagnosticAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});

export const Device: Model<DeviceDoc> =
  (models.Device as Model<DeviceDoc>) ||
  model<DeviceDoc>("Device", DeviceSchema, "devices");

// ---------------------------------------------------------------------------
// TallyCompany
// ---------------------------------------------------------------------------
export interface TallyCompanyDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  deviceId?: mongoose.Types.ObjectId;
  companyGuid: string;
  companyName: string;
  isActive: boolean;
  /**
   * The date every `Ledger.openingBalance` for this company is stated AS AT — the
   * start of the Tally period those figures were captured under.
   *
   * Derived balances are `openingBalance + Σ(entries dated >= openingAsOf)`, so this
   * is what keeps the maths honest when Tally's loaded period changes. Also the
   * earliest date we can compute a balance for: ask for anything before it and we
   * have no opening to build on, so we say so rather than guess.
   */
  openingAsOf?: Date | null;
  /**
   * The start of the Tally period the ledgers' `closingBalance` snapshots were LAST
   * captured under (set on every full backfill, from the same basis the connector
   * reports as `openingAsOf` — but recorded even when the openings themselves are
   * rejected as a downgrade).
   *
   * Why it matters: Tally states a P&L ledger's closing balance as the activity
   * WITHIN the loaded period, not all-time. If someone narrows Tally's period and
   * resyncs, the stored closings shrink to that window while our voucher history
   * stays complete — reconciliation must compare P&L ledgers over
   * [closingFrom, now], not all-time, or every income/expense ledger "mismatches"
   * and the correctness gate blocks all date-filtered reports.
   */
  closingFrom?: Date | null;
  updatedAt: Date;
}

const TallyCompanySchema = new Schema<TallyCompanyDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  deviceId: { type: Schema.Types.ObjectId, ref: "Device" },
  companyGuid: { type: String, required: true },
  companyName: { type: String, required: true },
  isActive: { type: Boolean, default: true },
  openingAsOf: { type: Date, default: null },
  closingFrom: { type: Date, default: null },
  updatedAt: { type: Date, default: Date.now },
});
TallyCompanySchema.index({ orgId: 1, companyGuid: 1 }, { unique: true });

export const TallyCompany: Model<TallyCompanyDoc> =
  (models.TallyCompany as Model<TallyCompanyDoc>) ||
  model<TallyCompanyDoc>("TallyCompany", TallyCompanySchema, "tallyCompanies");

// ---------------------------------------------------------------------------
// PairingCode — one-time, short-TTL code that links a connector to an org.
// ---------------------------------------------------------------------------
export interface PairingCodeDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  code: string;
  expiresAt: Date;
  redeemedAt: Date | null;
  redeemedDeviceId: mongoose.Types.ObjectId | null;
  createdAt: Date;
}

const PairingCodeSchema = new Schema<PairingCodeDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
  code: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  redeemedAt: { type: Date, default: null },
  redeemedDeviceId: { type: Schema.Types.ObjectId, ref: "Device", default: null },
  createdAt: { type: Date, default: Date.now },
});
// TTL index: Mongo auto-purges the doc once expiresAt passes.
PairingCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PairingCode: Model<PairingCodeDoc> =
  (models.PairingCode as Model<PairingCodeDoc>) ||
  model<PairingCodeDoc>("PairingCode", PairingCodeSchema, "pairingCodes");

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------
export interface LedgerDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  tallyGuid: string;
  name: string;
  parent: string;
  closingBalance: number;
  openingBalance: number;
  alterId: number;
  gstin?: string;
  state?: string;
  pan?: string;
  updatedAt: Date;
}

const LedgerSchema = new Schema<LedgerDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  tallyGuid: { type: String, required: true },
  name: { type: String, required: true },
  parent: { type: String, default: "" },
  closingBalance: { type: Number, default: 0 },
  openingBalance: { type: Number, default: 0 },
  alterId: { type: Number, default: 0 },
  gstin: { type: String },
  state: { type: String },
  pan: { type: String },
  updatedAt: { type: Date, default: Date.now },
});
LedgerSchema.index({ orgId: 1, companyGuid: 1, tallyGuid: 1 }, { unique: true });
LedgerSchema.index({ orgId: 1, name: 1 });

export const Ledger: Model<LedgerDoc> =
  (models.Ledger as Model<LedgerDoc>) ||
  model<LedgerDoc>("Ledger", LedgerSchema, "ledgers");

// ---------------------------------------------------------------------------
// Voucher
// ---------------------------------------------------------------------------
export interface BankAllocationDoc {
  date: string;
  instrumentDate: string;
  instrumentNumber: string;
  transactionType: string;
  paymentFavouring?: string;
  amount: number;
  bankersDate?: string;
}

export interface VoucherEntryDoc {
  ledgerName: string;
  amount: number;
  bankAllocations?: BankAllocationDoc[];
}

export interface TaxBreakupDoc {
  taxRate: number;
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
}

export interface TdsBreakupDoc {
  sectionCode: string;
  deducteePan?: string;
  taxableValue: number;
  tdsAmount: number;
  rate: number;
  ledgerName: string;
}

export interface VoucherDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  tallyGuid: string;
  date: Date;
  voucherType: string;
  voucherNumber: string;
  partyName: string;
  amount: number;
  narration: string;
  alterId: number;
  entries: VoucherEntryDoc[];
  taxBreakups?: TaxBreakupDoc[];
  tdsBreakups?: TdsBreakupDoc[];
  /**
   * Tally "Optional" vouchers are provisional: they live in the book and export like
   * real vouchers, but Tally excludes them from every ledger balance — so every
   * derived figure must too (see `accountingVouchersOnly`). Cancelled likewise.
   * (Observed: one Optional GST invoice put 3 ledgers out by exactly its amount.)
   */
  isOptional?: boolean;
  isCancelled?: boolean;
  /**
   * Order numbers this voucher was booked AGAINST (Tally order tracking +
   * Reference field). A bill carrying a Sales Order's voucherNumber here is the
   * hard link that marks that order as billed.
   */
  orderRefs?: string[];
  updatedAt: Date;
}

const VoucherSchema = new Schema<VoucherDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  tallyGuid: { type: String, required: true },
  date: { type: Date, required: true },
  voucherType: { type: String, default: "" },
  voucherNumber: { type: String, default: "" },
  partyName: { type: String, default: "" },
  amount: { type: Number, default: 0 },
  narration: { type: String, default: "" },
  alterId: { type: Number, default: 0 },
  entries: {
    type: [{ 
      ledgerName: String, 
      amount: Number, 
      bankAllocations: {
        type: [{
          date: String,
          instrumentDate: String,
          instrumentNumber: String,
          transactionType: String,
          paymentFavouring: String,
          amount: Number,
          bankersDate: String,
          _id: false
        }],
        default: undefined
      },
      _id: false 
    }],
    default: [],
  },
  taxBreakups: {
    type: [{ taxRate: Number, taxableValue: Number, igstAmount: Number, cgstAmount: Number, sgstAmount: Number, _id: false }],
    default: [],
  },
  tdsBreakups: {
    type: [{ sectionCode: String, deducteePan: String, taxableValue: Number, tdsAmount: Number, rate: Number, ledgerName: String, _id: false }],
    default: [],
  },
  isOptional: { type: Boolean, default: false },
  isCancelled: { type: Boolean, default: false },
  orderRefs: { type: [String], default: [] },
  updatedAt: { type: Date, default: Date.now },
});
VoucherSchema.index({ orgId: 1, companyGuid: 1, tallyGuid: 1 }, { unique: true });
VoucherSchema.index({ orgId: 1, date: -1 });

export const Voucher: Model<VoucherDoc> =
  (models.Voucher as Model<VoucherDoc>) ||
  model<VoucherDoc>("Voucher", VoucherSchema, "vouchers");

// ---------------------------------------------------------------------------
// SyncState
// ---------------------------------------------------------------------------
export interface SyncStateDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  entityType: string;
  lastAlterId: number;
  lastSyncedAt: Date;
}

const SyncStateSchema = new Schema<SyncStateDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  entityType: { type: String, required: true },
  lastAlterId: { type: Number, default: 0 },
  lastSyncedAt: { type: Date, default: Date.now },
});
SyncStateSchema.index({ orgId: 1, companyGuid: 1, entityType: 1 }, { unique: true });

export const SyncState: Model<SyncStateDoc> =
  (models.SyncState as Model<SyncStateDoc>) ||
  model<SyncStateDoc>("SyncState", SyncStateSchema, "syncState");

// ---------------------------------------------------------------------------
// TallyGroup — the account-group hierarchy, used to classify ledgers by nature.
// ---------------------------------------------------------------------------
export interface TallyGroupDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  tallyGuid: string;
  name: string;
  parent: string;
  isRevenue: boolean;
  isDeemedPositive: boolean;
  alterId: number;
  updatedAt: Date;
}

const TallyGroupSchema = new Schema<TallyGroupDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  tallyGuid: { type: String, required: true },
  name: { type: String, required: true },
  parent: { type: String, default: "" },
  isRevenue: { type: Boolean, default: false },
  isDeemedPositive: { type: Boolean, default: false },
  alterId: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});
TallyGroupSchema.index({ orgId: 1, companyGuid: 1, tallyGuid: 1 }, { unique: true });
TallyGroupSchema.index({ orgId: 1, companyGuid: 1, name: 1 });

export const TallyGroup: Model<TallyGroupDoc> =
  (models.TallyGroup as Model<TallyGroupDoc>) ||
  model<TallyGroupDoc>("TallyGroup", TallyGroupSchema, "tallyGroups");

// ---------------------------------------------------------------------------
// AuditLog — an append-only record of who did what (writes, admin actions).
// ---------------------------------------------------------------------------
export interface AuditLogDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId | null;
  userEmail: string;
  action: string;
  detail: string;
  createdAt: Date;
}

const AuditLogSchema = new Schema<AuditLogDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
  userEmail: { type: String, default: "" },
  action: { type: String, required: true },
  detail: { type: String, default: "" },
  createdAt: { type: Date, default: Date.now },
});
AuditLogSchema.index({ orgId: 1, createdAt: -1 });

export const AuditLog: Model<AuditLogDoc> =
  (models.AuditLog as Model<AuditLogDoc>) ||
  model<AuditLogDoc>("AuditLog", AuditLogSchema, "auditLogs");

// ---------------------------------------------------------------------------
// WriteCommand — queued write the connector applies into Tally (Phase A).
// Tally stays the source of truth; this is just the outbound command queue.
// ---------------------------------------------------------------------------
export interface WriteCommandDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  companyName: string;
  commandId: string; // client-generated idempotency key (unique per org)
  kind: string; // "voucher.create"
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any; // normalized WriteVoucherPayload; connector builds the XML
  status: "pending" | "applied" | "failed" | "canceled";
  attempts: number;
  lastError: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tallyResult: any | null;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  appliedAt: Date | null;
}

const WriteCommandSchema = new Schema<WriteCommandDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  companyName: { type: String, default: "" },
  commandId: { type: String, required: true },
  kind: { type: String, required: true },
  payload: { type: Schema.Types.Mixed, required: true },
  status: {
    type: String,
    enum: ["pending", "applied", "failed", "canceled"],
    default: "pending",
  },
  attempts: { type: Number, default: 0 },
  lastError: { type: String, default: null },
  tallyResult: { type: Schema.Types.Mixed, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  createdAt: { type: Date, default: Date.now },
  appliedAt: { type: Date, default: null },
});
WriteCommandSchema.index({ orgId: 1, commandId: 1 }, { unique: true });
WriteCommandSchema.index({ orgId: 1, status: 1, createdAt: 1 });

export const WriteCommand: Model<WriteCommandDoc> =
  (models.WriteCommand as Model<WriteCommandDoc>) ||
  model<WriteCommandDoc>("WriteCommand", WriteCommandSchema, "writeCommands");
