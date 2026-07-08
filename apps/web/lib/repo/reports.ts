import mongoose from "mongoose";
import type {
  LedgerView,
  OutstandingView,
  OverviewSummary,
} from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, SyncState } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";

/**
 * Tenant-scoped READ access. Every function injects `orgId` into its query.
 * Dashboard pages and read APIs call these — never a model directly.
 *
 * Balances are classified by walking the synced group hierarchy (see
 * lib/repo/groups), so custom sub-groups are handled, not just primary groups.
 */

function oid(tenantId: string) {
  return new mongoose.Types.ObjectId(tenantId);
}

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

/** Names of ledgers of a given nature (e.g. payable = suppliers), sorted. */
export async function listPartyNames(
  tenantId: string,
  companyGuid: string,
  kind: "receivable" | "payable"
): Promise<string[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const [classifier, docs] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find({ orgId, companyGuid }).select("name parent").lean(),
  ]);
  return docs
    .filter((d) => classifier.natureOf(d.parent) === kind)
    .map((d) => d.name)
    .sort();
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
  const orgId = oid(tenantId);
  const [classifier, docs] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find({ orgId, companyGuid, closingBalance: { $ne: 0 } }).lean(),
  ]);

  const rows = docs
    .filter((d) => classifier.natureOf(d.parent) === kind)
    .map((d) => ({
      tallyGuid: d.tallyGuid,
      name: d.name,
      parent: d.parent,
      amount: d.closingBalance,
      updatedAt: d.updatedAt.toISOString(),
    }));
  rows.sort((a, b) => (kind === "receivable" ? b.amount - a.amount : a.amount - b.amount));
  return rows;
}

export async function getOverview(
  tenantId: string,
  companyGuid: string
): Promise<OverviewSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const todayStr = new Date().toISOString().slice(0, 10);
  const start = new Date(`${todayStr}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const [classifier, ledgers, todayVouchers, ledgerCount, voucherCount, sync] =
    await Promise.all([
      loadGroupClassifier(tenantId, companyGuid),
      Ledger.find({ orgId, companyGuid })
        .select("tallyGuid name parent closingBalance updatedAt")
        .lean(),
      Voucher.find({ orgId, companyGuid, date: { $gte: start, $lt: end } })
        .select("voucherType amount entries")
        .lean(),
      Ledger.countDocuments({ orgId, companyGuid }),
      Voucher.countDocuments({ orgId, companyGuid }),
      SyncState.find({ orgId, companyGuid }).sort({ lastSyncedAt: -1 }).limit(1).lean(),
    ]);

  // Classify every ledger by nature and accumulate. Balances are Dr-positive.
  let cash = 0;
  let bank = 0;
  let income = 0;
  let expense = 0;
  const receivables: OutstandingView[] = [];
  const payables: OutstandingView[] = [];
  const expenseLedgers = new Set<string>(); // lowercased names, for line-item lookup
  for (const d of ledgers) {
    const nature = classifier.natureOf(d.parent);
    const cb = d.closingBalance;
    switch (nature) {
      case "cash":
        cash += cb;
        break;
      case "bank":
        bank += cb;
        break;
      case "income":
        income += -cb; // income ledgers are Cr (negative) → positive figure
        break;
      case "expense":
        expense += cb;
        expenseLedgers.add(d.name.trim().toLowerCase());
        break;
      case "receivable":
        if (cb !== 0)
          receivables.push({
            tallyGuid: d.tallyGuid,
            name: d.name,
            parent: d.parent,
            amount: cb,
            updatedAt: d.updatedAt.toISOString(),
          });
        break;
      case "payable":
        if (cb !== 0)
          payables.push({
            tallyGuid: d.tallyGuid,
            name: d.name,
            parent: d.parent,
            amount: cb,
            updatedAt: d.updatedAt.toISOString(),
          });
        break;
    }
  }
  receivables.sort((a, b) => b.amount - a.amount);
  payables.sort((a, b) => a.amount - b.amount);

  // Today's activity. Sales/Purchases use the voucher total; expenses are the
  // Dr amounts hitting expense-nature ledgers (true attribution via line items).
  let todaySales = 0;
  let todayPurchases = 0;
  let todayExpenses = 0;
  for (const v of todayVouchers) {
    if (v.voucherType === "Sales") todaySales += v.amount;
    else if (v.voucherType === "Purchase") todayPurchases += v.amount;
    for (const e of v.entries ?? []) {
      if (e.amount > 0 && expenseLedgers.has(e.ledgerName.trim().toLowerCase()))
        todayExpenses += e.amount;
    }
  }

  const totalReceivables = receivables.reduce((s, r) => s + r.amount, 0);
  const totalPayables = payables.reduce((s, r) => s + Math.abs(r.amount), 0);

  return {
    cash,
    bank,
    cashAndBank: cash + bank,
    totalReceivables,
    totalPayables,
    todaySales,
    todayPurchases,
    todayExpenses,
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
