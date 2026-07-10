import mongoose from "mongoose";
import type {
  LedgerView,
  OutstandingView,
  OverviewSummary,
} from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";
import { computeBalanceMap, computeLedgerBalance } from "@/lib/repo/postings";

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
  skip?: number;
}

export async function listLedgers(
  tenantId: string,
  companyGuid: string,
  opts: ListLedgersOptions = {}
): Promise<{ data: LedgerView[]; total: number }> {
  await connectToDatabase();
  const filter: Record<string, unknown> = { orgId: oid(tenantId), companyGuid };
  if (opts.search && opts.search.trim()) {
    filter.name = { $regex: escapeRegex(opts.search.trim()), $options: "i" };
  }
  const [docs, total, balMap] = await Promise.all([
    Ledger.find(filter)
      .select("tallyGuid name parent closingBalance openingBalance updatedAt")
      .sort({ name: 1 })
      .skip(opts.skip ?? 0)
      .limit(opts.limit ?? 500)
      .lean(),
    Ledger.countDocuments(filter),
    computeBalanceMap(tenantId, companyGuid),
  ]);

  return {
    data: docs.map((d) => toLedgerView(d, balMap.get(d.name) ?? d.openingBalance)),
    total,
  };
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
  if (!doc) return null;
  const balance = await computeLedgerBalance(tenantId, companyGuid, doc.name);
  return toLedgerView(doc, balance);
}

/** Vouchers referencing a ledger by party name (drill-down from a ledger). */
export async function listVouchersForParty(
  tenantId: string,
  companyGuid: string,
  partyName: string,
  limit = 100,
  skip = 0
) {
  await connectToDatabase();
  const filter = { orgId: oid(tenantId), companyGuid, partyName };
  const [docs, total] = await Promise.all([
    Voucher.find(filter)
      .select("tallyGuid date voucherType voucherNumber partyName amount narration")
      .sort({ date: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Voucher.countDocuments(filter),
  ]);

  return {
    data: docs.map((d) => ({
      tallyGuid: d.tallyGuid,
      date: d.date.toISOString(),
      voucherType: d.voucherType,
      voucherNumber: d.voucherNumber,
      partyName: d.partyName,
      amount: d.amount,
      narration: d.narration,
    })),
    total,
  };
}

export interface RecentVoucher {
  id: string;
  date: string;
  voucherType: string;
  voucherNumber: string;
  narration: string;
  amount: number;
}

/**
 * Recently posted vouchers for a book (standalone: postings are immediate, so
 * this replaces the old command-status list). Newest first by insertion order.
 */
export async function listRecentVouchers(
  tenantId: string,
  companyGuid: string,
  types?: string[],
  limit = 25
): Promise<RecentVoucher[]> {
  await connectToDatabase();
  const filter: Record<string, unknown> = { orgId: oid(tenantId), companyGuid };
  if (types && types.length > 0) filter.voucherType = { $in: types };
  const docs = await Voucher.find(filter)
    .select("date voucherType voucherNumber narration amount")
    .sort({ _id: -1 })
    .limit(limit)
    .lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    date: d.date.toISOString().slice(0, 10),
    voucherType: d.voucherType,
    voucherNumber: d.voucherNumber,
    narration: d.narration,
    amount: d.amount,
  }));
}

export async function listOutstandings(
  tenantId: string,
  companyGuid: string,
  kind: "receivable" | "payable",
  limit = 500,
  skip = 0
): Promise<{ data: OutstandingView[]; total: number; totalAmount: number }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const [classifier, docs, balMap] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find({ orgId, companyGuid })
      .select("tallyGuid name parent updatedAt")
      .lean(),
    computeBalanceMap(tenantId, companyGuid),
  ]);

  const rows = docs
    .filter((d) => classifier.natureOf(d.parent) === kind)
    .map((d) => ({
      tallyGuid: d.tallyGuid,
      name: d.name,
      parent: d.parent,
      amount: balMap.get(d.name) ?? 0,
      updatedAt: d.updatedAt.toISOString(),
    }))
    .filter((r) => Math.round(r.amount * 100) !== 0);
  rows.sort((a, b) => (kind === "receivable" ? b.amount - a.amount : a.amount - b.amount));
  
  const totalAmount = rows.reduce((sum, r) => sum + r.amount, 0);

  return {
    data: rows.slice(skip, skip + limit),
    total: rows.length,
    totalAmount
  };
}

export async function getOverview(
  tenantId: string,
  companyGuid: string,
  startDate?: Date,
  endDate?: Date
): Promise<OverviewSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  let start = startDate;
  let end = endDate;
  
  if (!start || !end) {
    const todayStr = new Date().toISOString().slice(0, 10);
    start = new Date(`${todayStr}T00:00:00.000Z`);
    end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  }

  const [classifier, ledgers, balMap, periodVouchers, ledgerCount, voucherCount] =
    await Promise.all([
      loadGroupClassifier(tenantId, companyGuid),
      Ledger.find({ orgId, companyGuid })
        .select("tallyGuid name parent updatedAt")
        .lean(),
      computeBalanceMap(tenantId, companyGuid),
      Voucher.find({ orgId, companyGuid, date: { $gte: start, $lte: end } })
        .select("voucherType amount entries")
        .lean(),
      Ledger.countDocuments({ orgId, companyGuid }),
      Voucher.countDocuments({ orgId, companyGuid }),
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
    const cb = balMap.get(d.name) ?? 0;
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

  // Period activity. Sales/Purchases use the voucher total; expenses are the
  // Dr amounts hitting expense-nature ledgers (true attribution via line items).
  let periodSales = 0;
  let periodPurchases = 0;
  let periodExpenses = 0;
  for (const v of periodVouchers) {
    if (v.voucherType === "Sales") periodSales += v.amount;
    else if (v.voucherType === "Purchase") periodPurchases += v.amount;
    for (const e of v.entries ?? []) {
      if (e.amount > 0 && expenseLedgers.has(e.ledgerName.trim().toLowerCase()))
        periodExpenses += e.amount;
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
    todaySales: periodSales,
    todayPurchases: periodPurchases,
    todayExpenses: periodExpenses,
    income,
    expense,
    profitLoss: income - expense,
    ledgerCount,
    voucherCount,
    lastSyncedAt: null,
    topReceivables: receivables.slice(0, 5),
    topPayables: payables
      .map((p) => ({ ...p, amount: Math.abs(p.amount) }))
      .slice(0, 5),
  };
}

// ---------------------------------------------------------------------------

function toLedgerView(
  d: {
    tallyGuid: string;
    name: string;
    parent: string;
    openingBalance: number;
    updatedAt: Date;
  },
  closingBalance: number
): LedgerView {
  return {
    tallyGuid: d.tallyGuid,
    name: d.name,
    parent: d.parent,
    closingBalance,
    openingBalance: d.openingBalance,
    updatedAt: d.updatedAt.toISOString(),
  };
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
