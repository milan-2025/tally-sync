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

// Tally group names we treat as cash/bank, receivables and payables.
const CASH_BANK_PARENTS = [
  "Cash-in-Hand",
  "Bank Accounts",
  "Bank OD A/c",
  "Bank OCC A/c",
];
const RECEIVABLE_PARENTS = ["Sundry Debtors"];
const PAYABLE_PARENTS = ["Sundry Creditors"];

export interface ListLedgersOptions {
  search?: string;
  limit?: number;
}

export async function listLedgers(
  tenantId: string,
  opts: ListLedgersOptions = {}
): Promise<LedgerView[]> {
  await connectToDatabase();
  const filter: Record<string, unknown> = { orgId: oid(tenantId) };
  if (opts.search && opts.search.trim()) {
    filter.name = { $regex: escapeRegex(opts.search.trim()), $options: "i" };
  }
  const docs = await Ledger.find(filter)
    .sort({ name: 1 })
    .limit(opts.limit ?? 500)
    .lean();

  return docs.map(toLedgerView);
}

export async function getLedgerByGuid(
  tenantId: string,
  tallyGuid: string
): Promise<LedgerView | null> {
  await connectToDatabase();
  const doc = await Ledger.findOne({ orgId: oid(tenantId), tallyGuid }).lean();
  return doc ? toLedgerView(doc) : null;
}

/** Vouchers referencing a ledger by party name (drill-down from a ledger). */
export async function listVouchersForParty(
  tenantId: string,
  partyName: string,
  limit = 100
) {
  await connectToDatabase();
  const docs = await Voucher.find({ orgId: oid(tenantId), partyName })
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
  kind: "receivable" | "payable"
): Promise<OutstandingView[]> {
  await connectToDatabase();
  const parents = kind === "receivable" ? RECEIVABLE_PARENTS : PAYABLE_PARENTS;
  const docs = await Ledger.find({
    orgId: oid(tenantId),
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

export async function getOverview(tenantId: string): Promise<OverviewSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const [cashBankAgg, receivables, payables, ledgerCount, voucherCount, sync] =
    await Promise.all([
      Ledger.aggregate<{ total: number }>([
        { $match: { orgId, parent: { $in: CASH_BANK_PARENTS } } },
        { $group: { _id: null, total: { $sum: "$closingBalance" } } },
      ]),
      listOutstandings(tenantId, "receivable"),
      listOutstandings(tenantId, "payable"),
      Ledger.countDocuments({ orgId }),
      Voucher.countDocuments({ orgId }),
      SyncState.find({ orgId }).sort({ lastSyncedAt: -1 }).limit(1).lean(),
    ]);

  const totalReceivables = receivables.reduce((s, r) => s + r.amount, 0);
  const totalPayables = payables.reduce((s, r) => s + Math.abs(r.amount), 0);

  return {
    cashAndBank: cashBankAgg[0]?.total ?? 0,
    totalReceivables,
    totalPayables,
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
