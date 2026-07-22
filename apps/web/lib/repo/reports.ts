import mongoose from "mongoose";
import type {
  LedgerView,
  OutstandingView,
  OverviewSummary,
  OverviewResult,
} from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, SyncState } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";
import {
  computeBalanceMap,
  computeMovementMap,
  reconcileBalances,
  getOpeningBasis,
  isAccountingVoucherType,
  isSalesVoucherType,
  isPurchaseVoucherType,
} from "@/lib/repo/postings";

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
  /** Show each ledger's balance as at this date instead of Tally's live snapshot. */
  asOf?: Date;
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
  const [docs, total, asAt] = await Promise.all([
    Ledger.find(filter)
      .select("tallyGuid name parent closingBalance openingBalance updatedAt")
      .sort({ name: 1 })
      .skip(opts.skip ?? 0)
      .limit(opts.limit ?? 500)
      .lean(),
    Ledger.countDocuments(filter),
    opts.asOf
      ? computeBalanceMap(tenantId, companyGuid, opts.asOf)
      : Promise.resolve(null),
  ]);

  const data = docs.map(toLedgerView);
  if (asAt) {
    // Restate the closing balance as at the requested date.
    for (const d of data) d.closingBalance = asAt.get(d.name) ?? 0;
  }
  return { data, total };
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

/** Outstanding receivables/payables, as at `asOf` (or live from Tally's snapshot). */
export async function listOutstandings(
  tenantId: string,
  companyGuid: string,
  kind: "receivable" | "payable",
  limit = 500,
  skip = 0,
  asOf?: Date
): Promise<{ data: OutstandingView[]; total: number; totalAmount: number }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  // When restating as at a date we must consider every ledger, not just those with a
  // non-zero balance *now* — a party settled since then still owed money back then.
  const [classifier, docs, asAt] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find(
      asOf
        ? { orgId, companyGuid }
        : { orgId, companyGuid, closingBalance: { $ne: 0 } }
    )
      .select("tallyGuid name parent closingBalance updatedAt")
      .lean(),
    asOf ? computeBalanceMap(tenantId, companyGuid, asOf) : Promise.resolve(null),
  ]);

  const rows = docs
    .filter((d) => classifier.natureOf(d.parent) === kind)
    .map((d) => ({
      tallyGuid: d.tallyGuid,
      name: d.name,
      parent: d.parent,
      amount: asAt ? asAt.get(d.name) ?? 0 : d.closingBalance,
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

/**
 * Dashboard summary.
 *
 * Two modes:
 *  - **Unfiltered (no date range)** — balances come straight from Tally's snapshot
 *    (`Ledger.closingBalance`), exactly as before. Tally is the master here, so the
 *    default view can never contradict it. Period activity defaults to *today*.
 *  - **Filtered (a date range given)** — Tally's snapshot only knows "now", so
 *    balances are derived from postings as at the range end, and income/expense from
 *    movement within the range. Derived figures are served ONLY if `reconcileBalances`
 *    proves our postings tie out to Tally; otherwise we return `blocked` and the caller
 *    shows the reason instead of a wrong number.
 *
 * Each bound defaults independently: a `from` with no `to` means "from X until now",
 * NOT "today" (which is what the old `if (!start || !end)` reset produced).
 */
export async function getOverview(
  tenantId: string,
  companyGuid: string,
  startDate?: Date,
  endDate?: Date
): Promise<OverviewResult> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const dateFiltered = !!(startDate || endDate);

  let start: Date;
  let end: Date;
  if (dateFiltered) {
    // Independent defaults — a one-sided range stays one-sided.
    start = startDate ?? new Date(0);
    end = endDate ?? new Date();
  } else {
    // Unfiltered default: today's activity (unchanged behaviour).
    const todayStr = new Date().toISOString().slice(0, 10);
    start = new Date(`${todayStr}T00:00:00.000Z`);
    end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  }

  // Gate: never derive from postings we haven't proven against Tally.
  if (dateFiltered) {
    // Can't state a balance earlier than the opening figures themselves — see
    // getOpeningBasis. Say so instead of deriving something meaningless.
    const basis = await getOpeningBasis(tenantId, companyGuid);
    if (basis && end < basis) {
      const d = basis.toISOString().slice(0, 10);
      return {
        status: "blocked",
        reason:
          `We only hold balances from ${d} onwards — Tally reports opening balances ` +
          `as at the start of the period it has open, and earlier activity is already ` +
          `folded into them. To go back further, open the wider period in TallyPrime ` +
          `(Alt+F2) and run a Resync.`,
        mismatches: [],
        orphanLedgerNames: [],
        ledgerCount: 0,
      };
    }

    const recon = await reconcileBalances(tenantId, companyGuid);
    if (!recon.ok) {
      return {
        status: "blocked",
        reason: recon.reason ?? "Postings do not reconcile with Tally.",
        mismatches: recon.mismatches.slice(0, 50),
        orphanLedgerNames: recon.orphanLedgerNames.slice(0, 50),
        ledgerCount: recon.ledgerCount,
      };
    }
  }

  const [classifier, ledgers, periodVouchers, ledgerCount, voucherCount, sync] =
    await Promise.all([
      loadGroupClassifier(tenantId, companyGuid),
      Ledger.find({ orgId, companyGuid })
        .select("tallyGuid name parent closingBalance updatedAt")
        .lean(),
      Voucher.find({ orgId, companyGuid, date: { $gte: start, $lte: end } })
        .select("voucherType amount entries isOptional isCancelled")
        .lean(),
      Ledger.countDocuments({ orgId, companyGuid }),
      Voucher.countDocuments({ orgId, companyGuid }),
      SyncState.find({ orgId, companyGuid }).sort({ lastSyncedAt: -1 }).limit(1).lean(),
    ]);

  // Filtered: balances as at the range end, and P&L from movement in the range.
  // (Reconciliation passed above, so these provably tie out to Tally.)
  const asAtBalance = dateFiltered
    ? await computeBalanceMap(tenantId, companyGuid, end)
    : null;
  const periodMovement = dateFiltered
    ? await computeMovementMap(tenantId, companyGuid, start, end)
    : null;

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
    // Balance-sheet natures are "as at" a date → cumulative balance.
    // P&L natures are a flow → movement WITHIN the period, not a cumulative total.
    // Unfiltered, both fall back to Tally's snapshot (behaviour unchanged).
    const cb = asAtBalance ? asAtBalance.get(d.name) ?? 0 : d.closingBalance;
    const mv = periodMovement ? periodMovement.get(d.name) ?? 0 : d.closingBalance;
    switch (nature) {
      case "cash":
        cash += cb;
        break;
      case "bank":
        bank += cb;
        break;
      case "income":
        income += -mv; // income ledgers are Cr (negative) → positive figure
        break;
      case "expense":
        expense += mv;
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
    // Orders/memos carry ledger lines but never post — they're not activity.
    if (!isAccountingVoucherType(v.voucherType)) continue;
    // Optional/cancelled vouchers exist in the book but post nothing in Tally.
    if (v.isOptional || v.isCancelled) continue;
    // Voucher types are user-named in Tally ("SALE GST", "Purchase GST", …), so match
    // on the word rather than an exact "Sales"/"Purchase" string.
    if (isSalesVoucherType(v.voucherType)) periodSales += v.amount;
    else if (isPurchaseVoucherType(v.voucherType)) periodPurchases += v.amount;
    for (const e of v.entries ?? []) {
      if (e.amount > 0 && expenseLedgers.has(e.ledgerName.trim().toLowerCase()))
        periodExpenses += e.amount;
    }
  }

  const totalReceivables = receivables.reduce((s, r) => s + r.amount, 0);
  const totalPayables = payables.reduce((s, r) => s + Math.abs(r.amount), 0);

  return {
    status: "ok",
    summary: {
      cash,
      bank,
      cashAndBank: cash + bank,
      totalReceivables,
      totalPayables,
      periodSales,
      periodPurchases,
      periodExpenses,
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
      dateFiltered,
      asOf: dateFiltered ? end.toISOString().slice(0, 10) : null,
    },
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
