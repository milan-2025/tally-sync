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
// TallyCompany — a "book" the app owns (app-created or imported from Tally).
// ---------------------------------------------------------------------------
export interface TallyCompanyDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  companyName: string;
  isActive: boolean;
  updatedAt: Date;
}

const TallyCompanySchema = new Schema<TallyCompanyDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  companyName: { type: String, required: true },
  isActive: { type: Boolean, default: true },
  updatedAt: { type: Date, default: Date.now },
});
TallyCompanySchema.index({ orgId: 1, companyGuid: 1 }, { unique: true });

export const TallyCompany: Model<TallyCompanyDoc> =
  (models.TallyCompany as Model<TallyCompanyDoc>) ||
  model<TallyCompanyDoc>("TallyCompany", TallyCompanySchema, "tallyCompanies");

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
  hsnCode?: string;
}

export interface TdsBreakupDoc {
  sectionCode: string;
  deducteePan?: string;
  taxableValue: number;
  tdsAmount: number;
  rate: number;
  ledgerName: string;
}

export interface VoucherItemDoc {
  stockItem: string;
  quantity: number;
  rate: number;
  amount: number;
  hsnCode?: string;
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
  items?: VoucherItemDoc[];
  itemLedger?: string;
  unit?: string;
  taxBreakups?: TaxBreakupDoc[];
  tdsBreakups?: TdsBreakupDoc[];
  partyGstin?: string;
  placeOfSupply?: string;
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
  items: {
    type: [{ stockItem: String, quantity: Number, rate: Number, amount: Number, hsnCode: String, _id: false }],
    default: [],
  },
  itemLedger: { type: String, default: "" },
  unit: { type: String, default: "" },
  taxBreakups: {
    type: [{ taxRate: Number, taxableValue: Number, igstAmount: Number, cgstAmount: Number, sgstAmount: Number, hsnCode: String, _id: false }],
    default: [],
  },
  tdsBreakups: {
    type: [{ sectionCode: String, deducteePan: String, taxableValue: Number, tdsAmount: Number, rate: Number, ledgerName: String, _id: false }],
    default: [],
  },
  partyGstin: { type: String, default: "" },
  placeOfSupply: { type: String, default: "" },
  updatedAt: { type: Date, default: Date.now },
});
VoucherSchema.index({ orgId: 1, companyGuid: 1, tallyGuid: 1 }, { unique: true });
VoucherSchema.index({ orgId: 1, date: -1 });

export const Voucher: Model<VoucherDoc> =
  (models.Voucher as Model<VoucherDoc>) ||
  model<VoucherDoc>("Voucher", VoucherSchema, "vouchers");

// ---------------------------------------------------------------------------
// Unit
// ---------------------------------------------------------------------------
export interface UnitDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  tallyGuid: string;
  name: string;
  formalName: string;
  alterId: number;
  updatedAt: Date;
}

const UnitSchema = new Schema<UnitDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  tallyGuid: { type: String, required: true },
  name: { type: String, required: true },
  formalName: { type: String, default: "" },
  alterId: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});
UnitSchema.index({ orgId: 1, companyGuid: 1, tallyGuid: 1 }, { unique: true });

export const Unit: Model<UnitDoc> =
  (models.Unit as Model<UnitDoc>) ||
  model<UnitDoc>("Unit", UnitSchema, "units");

// ---------------------------------------------------------------------------
// StockItem
// ---------------------------------------------------------------------------
export interface StockItemDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  tallyGuid: string;
  name: string;
  parent: string;
  unit: string;
  openingBalance: number;
  openingRate: number;
  openingValue: number;
  alterId: number;
  hsnCode?: string;
  updatedAt: Date;
}

const StockItemSchema = new Schema<StockItemDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  tallyGuid: { type: String, required: true },
  name: { type: String, required: true },
  parent: { type: String, default: "" },
  unit: { type: String, default: "" },
  openingBalance: { type: Number, default: 0 },
  openingRate: { type: Number, default: 0 },
  openingValue: { type: Number, default: 0 },
  alterId: { type: Number, default: 0 },
  hsnCode: { type: String, default: "" },
  updatedAt: { type: Date, default: Date.now },
});
StockItemSchema.index({ orgId: 1, companyGuid: 1, tallyGuid: 1 }, { unique: true });
StockItemSchema.index({ orgId: 1, companyGuid: 1, name: 1 });

export const StockItem: Model<StockItemDoc> =
  (models.StockItem as Model<StockItemDoc>) ||
  model<StockItemDoc>("StockItem", StockItemSchema, "stockItems");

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
// Counter — atomic per-book, per-key sequence for app-assigned voucher numbers.
// The app assigns voucher numbers; `key` is scoped by voucher type + FY label.
// ---------------------------------------------------------------------------
export interface CounterDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  key: string; // e.g. voucher type "Payment"
  seq: number;
}

const CounterSchema = new Schema<CounterDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  key: { type: String, required: true },
  seq: { type: Number, default: 0 },
});
CounterSchema.index({ orgId: 1, companyGuid: 1, key: 1 }, { unique: true });

export const Counter: Model<CounterDoc> =
  (models.Counter as Model<CounterDoc>) ||
  model<CounterDoc>("Counter", CounterSchema, "counters");

// ---------------------------------------------------------------------------
// FinancialYear — accounting period per book (STANDALONE, Phase 3). Scopes
// voucher numbering and gates posting (a closed year rejects new vouchers).
// ---------------------------------------------------------------------------
export interface FinancialYearDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  label: string; // e.g. "2025-26"
  startDate: Date;
  endDate: Date;
  status: "open" | "closed";
  createdAt: Date;
}

const FinancialYearSchema = new Schema<FinancialYearDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  label: { type: String, required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  status: { type: String, enum: ["open", "closed"], default: "open" },
  createdAt: { type: Date, default: Date.now },
});
FinancialYearSchema.index({ orgId: 1, companyGuid: 1, label: 1 }, { unique: true });

export const FinancialYear: Model<FinancialYearDoc> =
  (models.FinancialYear as Model<FinancialYearDoc>) ||
  model<FinancialYearDoc>("FinancialYear", FinancialYearSchema, "financialYears");
