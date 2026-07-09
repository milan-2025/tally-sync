import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";

/**
 * Financial statements + reports, computed from synced ledgers/vouchers and the
 * group classifier. Balances are Dr-positive, Cr-negative (our convention).
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

// --- Trial Balance ---
export interface TrialBalanceRow {
  name: string;
  parent: string;
  dr: number;
  cr: number;
}

export async function trialBalance(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  const docs = await Ledger.find({ orgId: oid(tenantId), companyGuid })
    .select("name parent closingBalance")
    .sort({ parent: 1, name: 1 })
    .lean();
  const rows: TrialBalanceRow[] = docs
    .filter((d) => Math.round(d.closingBalance * 100) !== 0)
    .map((d) => ({
      name: d.name,
      parent: d.parent,
      dr: d.closingBalance > 0 ? d.closingBalance : 0,
      cr: d.closingBalance < 0 ? -d.closingBalance : 0,
    }));
  const totalDr = rows.reduce((s, r) => s + r.dr, 0);
  const totalCr = rows.reduce((s, r) => s + r.cr, 0);
  return { rows, totalDr, totalCr };
}

// --- Shared: classify all ledgers once ---
interface ClassifiedLedger {
  name: string;
  parent: string;
  cb: number;
  nature: string;
}
async function classifiedLedgers(
  tenantId: string,
  companyGuid: string
): Promise<ClassifiedLedger[]> {
  const orgId = oid(tenantId);
  const [classifier, docs] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find({ orgId, companyGuid }).select("name parent closingBalance").lean(),
  ]);
  return docs.map((d) => ({
    name: d.name,
    parent: d.parent,
    cb: d.closingBalance,
    nature: classifier.natureOf(d.parent),
  }));
}

export interface AmountRow {
  name: string;
  parent: string;
  amount: number;
}

// --- Profit & Loss ---
export async function profitAndLoss(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  const leds = await classifiedLedgers(tenantId, companyGuid);
  const nonZero = (l: ClassifiedLedger) => Math.round(l.cb * 100) !== 0;
  const income: AmountRow[] = leds
    .filter((l) => l.nature === "income" && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: -l.cb })); // Cr → positive
  const expense: AmountRow[] = leds
    .filter((l) => l.nature === "expense" && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }));
  const totalIncome = income.reduce((s, r) => s + r.amount, 0);
  const totalExpense = expense.reduce((s, r) => s + r.amount, 0);
  return {
    income: income.sort((a, b) => b.amount - a.amount),
    expense: expense.sort((a, b) => b.amount - a.amount),
    totalIncome,
    totalExpense,
    netProfit: totalIncome - totalExpense,
  };
}

// --- Balance Sheet ---
const ASSET_NATURES = new Set(["cash", "bank", "receivable", "asset"]);
const LIABILITY_NATURES = new Set(["payable", "liability"]);

export async function balanceSheet(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  const leds = await classifiedLedgers(tenantId, companyGuid);
  const nonZero = (l: ClassifiedLedger) => Math.round(l.cb * 100) !== 0;
  const assets: AmountRow[] = leds
    .filter((l) => ASSET_NATURES.has(l.nature) && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }));
  const liabilities: AmountRow[] = leds
    .filter((l) => LIABILITY_NATURES.has(l.nature) && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: -l.cb })); // Cr → positive
  const income = leds
    .filter((l) => l.nature === "income")
    .reduce((s, l) => s - l.cb, 0);
  const expense = leds
    .filter((l) => l.nature === "expense")
    .reduce((s, l) => s + l.cb, 0);
  const netProfit = income - expense;
  return {
    assets: assets.sort((a, b) => b.amount - a.amount),
    liabilities: liabilities.sort((a, b) => b.amount - a.amount),
    totalAssets: assets.reduce((s, r) => s + r.amount, 0),
    totalLiabilities: liabilities.reduce((s, r) => s + r.amount, 0),
    netProfit,
  };
}

// --- Expense report (expense heads with totals) ---
export async function expenseReport(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  const leds = await classifiedLedgers(tenantId, companyGuid);
  const rows: AmountRow[] = leds
    .filter((l) => l.nature === "expense" && Math.round(l.cb * 100) !== 0)
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }))
    .sort((a, b) => b.amount - a.amount);
  return { rows, total: rows.reduce((s, r) => s + r.amount, 0) };
}

// --- Sales / Purchase report (vouchers by type) ---
export interface VoucherReportRow {
  date: string;
  voucherType: string;
  voucherNumber: string;
  partyName: string;
  amount: number;
}

export async function voucherReport(
  tenantId: string,
  companyGuid: string,
  types: string[]
) {
  await connectToDatabase();
  const docs = await Voucher.find({
    orgId: oid(tenantId),
    companyGuid,
    voucherType: { $in: types },
  })
    .select("date voucherType voucherNumber partyName amount")
    .sort({ date: -1 })
    .limit(500)
    .lean();
  const rows: VoucherReportRow[] = docs.map((d) => ({
    date: d.date.toISOString(),
    voucherType: d.voucherType,
    voucherNumber: d.voucherNumber,
    partyName: d.partyName,
    amount: d.amount,
  }));
  return { rows, total: rows.reduce((s, r) => s + r.amount, 0) };
}
