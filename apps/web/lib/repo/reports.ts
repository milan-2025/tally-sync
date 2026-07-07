import mongoose from "mongoose";
import type {
  LedgerView,
  OutstandingView,
  OverviewSummary,
} from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, SyncState } from "@/lib/models";

/**
 * Tenant-scoped READ access. Every function injects `orgId` into its query.
 * Dashboard pages and read APIs call these — never a model directly.
 */

function oid(tenantId: string) {
  return new mongoose.Types.ObjectId(tenantId);
}

// Tally group names, by nature. NOTE: matched on a ledger's DIRECT parent, so a
// custom sub-group (e.g. "HDFC" under "Bank Accounts") is missed until we sync
// the group hierarchy — a known Phase C follow-up.
const CASH_PARENTS = ["Cash-in-Hand"];
const BANK_PARENTS = ["Bank Accounts", "Bank OD A/c", "Bank OCC A/c"];
const RECEIVABLE_PARENTS = ["Sundry Debtors"];
const PAYABLE_PARENTS = ["Sundry Creditors"];
const INCOME_PARENTS = [
  "Sales Accounts",
  "Direct Incomes",
  "Indirect Incomes",
  "Income (Direct)",
  "Income (Indirect)",
];
const EXPENSE_PARENTS = [
  "Purchase Accounts",
  "Direct Expenses",
  "Indirect Expenses",
  "Expenses (Direct)",
  "Expenses (Indirect)",
];

export interface ListLedgersOptions {
  search?: string;
  limit?: number;
}

export async function listLedgers(
  tenantId: string,
  companyGuid: string,
  opts: ListLedgersOptions = {}
): Promise<LedgerView[]> {
  await connectToDatabase();
  const filter: Record<string, unknown> = { orgId: oid(tenantId), companyGuid };
  if (opts.search && opts.search.trim()) {
    filter.name = { $regex: escapeRegex(opts.search.trim()), $options: "i" };
  }
  const docs = await Ledger.find(filter)
    .sort({ name: 1 })
    .limit(opts.limit ?? 500)
    .lean();

  return docs.map(toLedgerView);
}

/** Distinct group (parent) names used by this company's ledgers. */
export async function listLedgerGroups(
  tenantId: string,
  companyGuid: string
): Promise<string[]> {
  await connectToDatabase();
  const groups = await Ledger.distinct("parent", {
    orgId: oid(tenantId),
    companyGuid,
  });
  return (groups as string[]).filter((g) => g && g.trim()).sort();
}

export async function getLedgerByGuid(
  tenantId: string,
  companyGuid: string,
  tallyGuid: string
): Promise<LedgerView | null> {
  await connectToDatabase();
  const doc = await Ledger.findOne({
    orgId: oid(tenantId),
    companyGuid,
    tallyGuid,
  }).lean();
  return doc ? toLedgerView(doc) : null;
}

/** Vouchers referencing a ledger by party name (drill-down from a ledger). */
export async function listVouchersForParty(
  tenantId: string,
  companyGuid: string,
  partyName: string,
  limit = 100
) {
  await connectToDatabase();
  const docs = await Voucher.find({ orgId: oid(tenantId), companyGuid, partyName })
    .sort({ date: -1 })
    .limit(limit)
    .lean();
  return docs.map((d) => ({
    tallyGuid: d.tallyGuid,
    date: d.date.toISOString(),
    voucherType: d.voucherType,
    voucherNumber: d.voucherNumber,
    partyName: d.partyName,
    amount: d.amount,
    narration: d.narration,
  }));
}

export async function listOutstandings(
  tenantId: string,
  companyGuid: string,
  kind: "receivable" | "payable"
): Promise<OutstandingView[]> {
  await connectToDatabase();
  const parents = kind === "receivable" ? RECEIVABLE_PARENTS : PAYABLE_PARENTS;
  const docs = await Ledger.find({
    orgId: oid(tenantId),
    companyGuid,
    parent: { $in: parents },
    closingBalance: { $ne: 0 },
  })
    .sort({ closingBalance: kind === "receivable" ? -1 : 1 })
    .lean();

  return docs.map((d) => ({
    tallyGuid: d.tallyGuid,
    name: d.name,
    parent: d.parent,
    amount: d.closingBalance,
    updatedAt: d.updatedAt.toISOString(),
  }));
}

export async function getOverview(
  tenantId: string,
  companyGuid: string
): Promise<OverviewSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  // Sum ledger closing balances for a set of groups. Balances are Dr-positive.
  const sumBalance = async (parents: string[]) => {
    const agg = await Ledger.aggregate<{ total: number }>([
      { $match: { orgId, companyGuid, parent: { $in: parents } } },
      { $group: { _id: null, total: { $sum: "$closingBalance" } } },
    ]);
    return agg[0]?.total ?? 0;
  };

  // Sum today's voucher totals for the given voucher types.
  const todayStr = new Date().toISOString().slice(0, 10);
  const start = new Date(`${todayStr}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const sumTodayVouchers = async (types: string[]) => {
    const agg = await Voucher.aggregate<{ total: number }>([
      {
        $match: {
          orgId,
          companyGuid,
          voucherType: { $in: types },
          date: { $gte: start, $lt: end },
        },
      },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]);
    return agg[0]?.total ?? 0;
  };

  const [
    cash,
    bank,
    incomeBal,
    expense,
    receivables,
    payables,
    todaySales,
    todayPurchases,
    todayPayments,
    ledgerCount,
    voucherCount,
    sync,
  ] = await Promise.all([
    sumBalance(CASH_PARENTS),
    sumBalance(BANK_PARENTS),
    sumBalance(INCOME_PARENTS),
    sumBalance(EXPENSE_PARENTS),
    listOutstandings(tenantId, companyGuid, "receivable"),
    listOutstandings(tenantId, companyGuid, "payable"),
    sumTodayVouchers(["Sales"]),
    sumTodayVouchers(["Purchase"]),
    sumTodayVouchers(["Payment"]),
    Ledger.countDocuments({ orgId, companyGuid }),
    Voucher.countDocuments({ orgId, companyGuid }),
    SyncState.find({ orgId, companyGuid }).sort({ lastSyncedAt: -1 }).limit(1).lean(),
  ]);

  const totalReceivables = receivables.reduce((s, r) => s + r.amount, 0);
  const totalPayables = payables.reduce((s, r) => s + Math.abs(r.amount), 0);
  // Income ledgers are Cr (negative balance); flip to a positive income figure.
  const income = -incomeBal;

  return {
    cash,
    bank,
    cashAndBank: cash + bank,
    totalReceivables,
    totalPayables,
    todaySales,
    todayPurchases,
    todayPayments,
    income,
    expense,
    profitLoss: income - expense,
    ledgerCount,
    voucherCount,
    lastSyncedAt: sync[0]?.lastSyncedAt?.toISOString() ?? null,
    topReceivables: receivables.slice(0, 5),
    topPayables: payables
      .map((p) => ({ ...p, amount: Math.abs(p.amount) }))
      .slice(0, 5),
  };
}

// ---------------------------------------------------------------------------

function toLedgerView(d: {
  tallyGuid: string;
  name: string;
  parent: string;
  closingBalance: number;
  openingBalance: number;
  updatedAt: Date;
}): LedgerView {
  return {
    tallyGuid: d.tallyGuid,
    name: d.name,
    parent: d.parent,
    closingBalance: d.closingBalance,
    openingBalance: d.openingBalance,
    updatedAt: d.updatedAt.toISOString(),
  };
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
