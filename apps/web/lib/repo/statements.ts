import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, TallyGroup } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";
import { computeLedgerBalances, computePeriodMovements } from "@/lib/repo/postings";
import { calculateClosingStockFIFO } from "@/lib/repo/inventory";

/** A financial-year window for period-scoped statements. */
export interface Period {
  start: Date;
  end: Date;
}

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

export async function trialBalance(
  tenantId: string,
  companyGuid: string,
  asOf?: Date
) {
  // Balances computed from postings up to `asOf` (year-end), else all-time.
  const balances = await computeLedgerBalances(tenantId, companyGuid, asOf);
  const rows: TrialBalanceRow[] = balances
    .filter((d) => Math.round(d.balance * 100) !== 0)
    .sort((a, b) => a.parent.localeCompare(b.parent) || a.name.localeCompare(b.name))
    .map((d) => ({
      name: d.name,
      parent: d.parent,
      dr: d.balance > 0 ? d.balance : 0,
      cr: d.balance < 0 ? -d.balance : 0,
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

/** Classified CUMULATIVE balances as-at a date (for balance sheet / trial balance). */
async function classifiedBalances(
  tenantId: string,
  companyGuid: string,
  asOf?: Date
): Promise<ClassifiedLedger[]> {
  const [classifier, balances] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    computeLedgerBalances(tenantId, companyGuid, asOf),
  ]);
  return balances.map((b) => ({
    name: b.name,
    parent: b.parent,
    cb: b.balance,
    nature: classifier.natureOf(b.parent),
  }));
}

/** Classified WITHIN-PERIOD movement (for P&L / expense report of one year). */
async function classifiedMovements(
  tenantId: string,
  companyGuid: string,
  period: Period
): Promise<ClassifiedLedger[]> {
  const [classifier, movements] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    computePeriodMovements(tenantId, companyGuid, period.start, period.end),
  ]);
  return movements.map((m) => ({
    name: m.name,
    parent: m.parent,
    cb: m.balance,
    nature: classifier.natureOf(m.parent),
  }));
}

export interface AmountRow {
  name: string;
  parent: string;
  amount: number;
}

// --- Profit & Loss (for one financial year when `period` is given) ---
export async function profitAndLoss(
  tenantId: string,
  companyGuid: string,
  period?: Period
) {
  await connectToDatabase();
  // Period → activity within the year (resets each year); no period → all-time.
  const leds = period
    ? await classifiedMovements(tenantId, companyGuid, period)
    : await classifiedBalances(tenantId, companyGuid);
  const nonZero = (l: ClassifiedLedger) => Math.round(l.cb * 100) !== 0;
  const income: AmountRow[] = leds
    .filter((l) => l.nature === "income" && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: -l.cb })); // Cr → positive
  const expense: AmountRow[] = leds
    .filter((l) => l.nature === "expense" && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }));

  const closingStockValue = await calculateClosingStockFIFO(tenantId, companyGuid, period?.end);
  if (Math.round(closingStockValue * 100) !== 0) {
    income.push({ name: "Closing Stock", parent: "Stock-in-Hand", amount: closingStockValue });
  }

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

// --- Balance Sheet (as-at the year-end when `asOf` is given) ---
const ASSET_NATURES = new Set(["cash", "bank", "receivable", "asset"]);
const LIABILITY_NATURES = new Set(["payable", "liability"]);

export async function balanceSheet(
  tenantId: string,
  companyGuid: string,
  asOf?: Date
) {
  await connectToDatabase();
  const leds = await classifiedBalances(tenantId, companyGuid, asOf);
  const nonZero = (l: ClassifiedLedger) => Math.round(l.cb * 100) !== 0;
  const assets: AmountRow[] = leds
    .filter((l) => ASSET_NATURES.has(l.nature) && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }));
  const liabilities: AmountRow[] = leds
    .filter((l) => LIABILITY_NATURES.has(l.nature) && nonZero(l))
    .map((l) => ({ name: l.name, parent: l.parent, amount: -l.cb })); // Cr → positive
  // Accumulated profit up to the date = retained earnings (sits under Capital).
  let incomeTotal = leds
    .filter((l) => l.nature === "income")
    .reduce((s, l) => s - l.cb, 0);
  const expenseTotal = leds
    .filter((l) => l.nature === "expense")
    .reduce((s, l) => s + l.cb, 0);
  
  const closingStockValue = await calculateClosingStockFIFO(tenantId, companyGuid, asOf);
  if (Math.round(closingStockValue * 100) !== 0) {
    assets.push({ name: "Closing Stock", parent: "Stock-in-Hand", amount: closingStockValue });
    incomeTotal += closingStockValue;
  }

  const netProfit = incomeTotal - expenseTotal;
  return {
    assets: assets.sort((a, b) => b.amount - a.amount),
    liabilities: liabilities.sort((a, b) => b.amount - a.amount),
    totalAssets: assets.reduce((s, r) => s + r.amount, 0),
    totalLiabilities: liabilities.reduce((s, r) => s + r.amount, 0),
    netProfit,
  };
}

// --- Expense report (expense heads with totals, within a year if given) ---
export async function expenseReport(
  tenantId: string,
  companyGuid: string,
  period?: Period,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const leds = period
    ? await classifiedMovements(tenantId, companyGuid, period)
    : await classifiedBalances(tenantId, companyGuid);
  const rows: AmountRow[] = leds
    .filter((l) => l.nature === "expense" && Math.round(l.cb * 100) !== 0)
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }))
    .sort((a, b) => b.amount - a.amount);

  const totalAmount = rows.reduce((s, r) => s + r.amount, 0);

  return {
    rows: rows.slice(skip, skip + limit),
    total: rows.length,
    totalAmount,
  };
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
  types: string[],
  period?: Period,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const filter: Record<string, unknown> = {
    orgId: oid(tenantId),
    companyGuid,
    voucherType: { $in: types },
  };
  if (period) filter.date = { $gte: period.start, $lte: period.end };
  const [docs, totalRecords, agg] = await Promise.all([
    Voucher.find(filter)
      .select("date voucherType voucherNumber partyName amount")
      .sort({ date: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Voucher.countDocuments(filter),
    Voucher.aggregate([
      { $match: filter },
      { $group: { _id: null, total: { $sum: "$amount" } } }
    ])
  ]);
  const rows: VoucherReportRow[] = docs.map((d) => ({
    date: d.date.toISOString(),
    voucherType: d.voucherType,
    voucherNumber: d.voucherNumber,
    partyName: d.partyName,
    amount: d.amount,
  }));
  const totalAmount = agg.length > 0 ? agg[0].total : 0;
  return { rows, total: totalRecords, totalAmount };
}

// ---------------------------------------------------------------------------
// Phase A: Chronological Books & Statements
// ---------------------------------------------------------------------------

export interface BookRow {
  date: string;
  voucherNumber: string;
  voucherType: string;
  particulars: string;
  dr: number;
  cr: number;
  balance: number;
}

function getParticulars(
  voucherEntries: { ledgerName: string }[],
  targetLedgerNames: Set<string>
): string {
  const others = voucherEntries.filter((e) => !targetLedgerNames.has(e.ledgerName));
  if (others.length === 0) return "As per Details";
  if (others.length === 1) return others[0].ledgerName;
  return "Multiple Ledgers";
}

function computeRunningBalance(
  openingBalance: number,
  entries: {
    date: Date;
    voucherNumber: string;
    voucherType: string;
    particulars: string;
    amount: number;
  }[]
): BookRow[] {
  let currentBalance = openingBalance;
  return entries.map((e) => {
    currentBalance += e.amount;
    return {
      date: e.date.toISOString(),
      voucherNumber: e.voucherNumber,
      voucherType: e.voucherType,
      particulars: e.particulars,
      dr: e.amount > 0 ? e.amount : 0,
      cr: e.amount < 0 ? -e.amount : 0,
      balance: currentBalance,
    };
  });
}

/**
 * Chronological running-balance book for a set of ledgers. When `period` is set,
 * the year's opening = base opening + those ledgers' movement BEFORE the year,
 * and rows are limited to vouchers within the year (correct per-year carry-in).
 */
async function ledgerSetBook(
  tenantId: string,
  companyGuid: string,
  ledgerNames: string[],
  baseOpening: number,
  period: Period | undefined,
  limit: number,
  skip: number
) {
  const orgId = oid(tenantId);
  const nameSet = new Set(ledgerNames);

  let opening = baseOpening;
  const vfilter: Record<string, unknown> = {
    orgId,
    companyGuid,
    "entries.ledgerName": { $in: ledgerNames },
  };

  if (period) {
    const pre = await Voucher.aggregate<{ total: number }>([
      {
        $match: {
          orgId,
          companyGuid,
          date: { $lt: period.start },
          "entries.ledgerName": { $in: ledgerNames },
        },
      },
      { $unwind: "$entries" },
      { $match: { "entries.ledgerName": { $in: ledgerNames } } },
      { $group: { _id: null, total: { $sum: "$entries.amount" } } },
    ]);
    opening += pre[0]?.total ?? 0;
    vfilter.date = { $gte: period.start, $lte: period.end };
  }

  const vouchers = await Voucher.find(vfilter)
    .select("date voucherNumber voucherType entries")
    .sort({ date: 1 })
    .lean();

  const rowsRaw = vouchers.map((v) => ({
    date: v.date,
    voucherNumber: v.voucherNumber,
    voucherType: v.voucherType,
    particulars: getParticulars(v.entries, nameSet),
    amount: v.entries
      .filter((e) => nameSet.has(e.ledgerName))
      .reduce((s, e) => s + e.amount, 0),
  }));

  const rows = computeRunningBalance(opening, rowsRaw);
  return {
    openingBalance: opening,
    rows: rows.slice(skip, skip + limit),
    total: rows.length,
    closingBalance: rows.length > 0 ? rows[rows.length - 1].balance : opening,
  };
}

// --- Cash Book ---
export async function cashBook(
  tenantId: string,
  companyGuid: string,
  period?: Period,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const classifier = await loadGroupClassifier(tenantId, companyGuid);
  const ledgers = await Ledger.find({ orgId, companyGuid })
    .select("name parent openingBalance")
    .lean();
  const cashLedgers = ledgers.filter((l) => classifier.natureOf(l.parent) === "cash");
  const baseOpening = cashLedgers.reduce((sum, l) => sum + l.openingBalance, 0);
  return ledgerSetBook(
    tenantId,
    companyGuid,
    cashLedgers.map((l) => l.name),
    baseOpening,
    period,
    limit,
    skip
  );
}

// --- Bank Book ---
export async function bankBook(
  tenantId: string,
  companyGuid: string,
  filterLedger?: string,
  period?: Period,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const classifier = await loadGroupClassifier(tenantId, companyGuid);
  const ledgers = await Ledger.find({ orgId, companyGuid })
    .select("name parent openingBalance")
    .lean();
  let bankLedgers = ledgers.filter((l) => classifier.natureOf(l.parent) === "bank");
  if (filterLedger) bankLedgers = bankLedgers.filter((l) => l.name === filterLedger);
  const baseOpening = bankLedgers.reduce((sum, l) => sum + l.openingBalance, 0);
  return ledgerSetBook(
    tenantId,
    companyGuid,
    bankLedgers.map((l) => l.name),
    baseOpening,
    period,
    limit,
    skip
  );
}

// --- Ledger Statement ---
export async function ledgerStatement(
  tenantId: string,
  companyGuid: string,
  ledgerName: string,
  period?: Period,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const ledger = await Ledger.findOne({ orgId, companyGuid, name: ledgerName }).lean();
  if (!ledger) return { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };
  return ledgerSetBook(
    tenantId,
    companyGuid,
    [ledger.name],
    ledger.openingBalance,
    period,
    limit,
    skip
  );
}

// --- GST Report ---
export interface GstReportSummary {
  ledgers: { name: string; outputTax: number; inputTax: number; netAmount: number }[];
  totalOutput: number;
  totalInput: number;
  netPayable: number;
}

export async function gstReport(
  tenantId: string,
  companyGuid: string,
  taxGroupName: string = "Duties & Taxes",
  period?: Period
): Promise<GstReportSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const taxLedgers = await Ledger.find({ orgId, companyGuid, parent: taxGroupName })
    .select("name parent")
    .lean();
  const taxLedgerNames = new Set(taxLedgers.map((l) => l.name));

  const vfilter: Record<string, unknown> = {
    orgId,
    companyGuid,
    "entries.ledgerName": { $in: Array.from(taxLedgerNames) },
  };
  if (period) vfilter.date = { $gte: period.start, $lte: period.end };

  const vouchers = await Voucher.find(vfilter).select("entries").lean();

  const ledgerSummary = new Map<string, { outputTax: number; inputTax: number }>();
  for (const name of taxLedgerNames) {
    ledgerSummary.set(name, { outputTax: 0, inputTax: 0 });
  }

  for (const v of vouchers) {
    for (const e of v.entries) {
      if (taxLedgerNames.has(e.ledgerName)) {
        const s = ledgerSummary.get(e.ledgerName)!;
        // Our convention: Dr is positive, Cr is negative.
        // Output tax (Sales) is a credit (negative amount).
        // Input tax (Purchase) is a debit (positive amount).
        if (e.amount < 0) s.outputTax += Math.abs(e.amount);
        else s.inputTax += e.amount;
      }
    }
  }

  const resultLedgers = Array.from(ledgerSummary.entries())
    .map(([name, s]) => ({
      name,
      outputTax: s.outputTax,
      inputTax: s.inputTax,
      netAmount: s.outputTax - s.inputTax,
    }))
    .filter((l) => l.outputTax !== 0 || l.inputTax !== 0)
    .sort((a, b) => b.netAmount - a.netAmount);

  const totalOutput = resultLedgers.reduce((sum, l) => sum + l.outputTax, 0);
  const totalInput = resultLedgers.reduce((sum, l) => sum + l.inputTax, 0);

  return {
    ledgers: resultLedgers,
    totalOutput,
    totalInput,
    netPayable: totalOutput - totalInput,
  };
}

// --- Daily Report (Phase C) ---
export interface DailyReportSummary {
  cashBalance: number;
  bankBalance: number;
  pendingCollections: number;
  pendingPayments: number;
  todaySales: number;
  todayPurchases: number;
  todayExpenses: number;
  todayProfit: number;
}

export async function dailyReport(
  tenantId: string,
  companyGuid: string,
  targetDate?: Date
): Promise<DailyReportSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  // Default to today if no date provided
  const dateObj = targetDate || new Date();
  const dateStr = dateObj.toISOString().slice(0, 10);
  const start = new Date(`${dateStr}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const [classifier, ledgers, dayVouchers] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    computeLedgerBalances(tenantId, companyGuid),
    Voucher.find({ orgId, companyGuid, date: { $gte: start, $lt: end } })
      .select("voucherType amount entries")
      .lean(),
  ]);

  let cashBalance = 0;
  let bankBalance = 0;
  let pendingCollections = 0;
  let pendingPayments = 0;
  const expenseLedgers = new Set<string>();

  for (const l of ledgers) {
    const nature = classifier.natureOf(l.parent);
    const cb = l.balance;
    if (nature === "cash") cashBalance += cb;
    else if (nature === "bank") bankBalance += cb;
    else if (nature === "receivable" && cb !== 0) pendingCollections += cb;
    else if (nature === "payable" && cb !== 0) pendingPayments += Math.abs(cb);
    else if (nature === "expense") expenseLedgers.add(l.name.trim().toLowerCase());
  }

  let todaySales = 0;
  let todayPurchases = 0;
  let todayExpenses = 0;

  for (const v of dayVouchers) {
    if (v.voucherType === "Sales") todaySales += v.amount;
    else if (v.voucherType === "Purchase") todayPurchases += v.amount;
    for (const e of v.entries ?? []) {
      if (e.amount > 0 && expenseLedgers.has(e.ledgerName.trim().toLowerCase())) {
        todayExpenses += e.amount;
      }
    }
  }

  const todayProfit = todaySales - todayPurchases - todayExpenses;

  return {
    cashBalance,
    bankBalance,
    pendingCollections,
    pendingPayments,
    todaySales,
    todayPurchases,
    todayExpenses,
    todayProfit,
  };
}

// ---------------------------------------------------------------------------
// Phase E: GST Returns (GSTR-1 & GSTR-3B)
// ---------------------------------------------------------------------------

export interface Gstr1B2bRow {
  gstin: string;
  partyName: string;
  invoiceNumber: string;
  invoiceDate: string;
  invoiceValue: number;
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  state: string;
}

export interface Gstr1B2cRow {
  state: string;
  taxRate: number;
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
}

export interface Gstr1HsnRow {
  hsnCode: string;
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
}

export async function gstr1Report(
  tenantId: string,
  companyGuid: string,
  start: Date,
  end: Date
) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  
  // Get all Sales and Credit/Debit Note vouchers with tax breakups
  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    voucherType: { $in: ["Sales", "Credit Note", "Debit Note"] },
    date: { $gte: start, $lte: end },
    "taxBreakups.0": { $exists: true }
  })
    .select("voucherType date voucherNumber partyName amount taxBreakups partyGstin placeOfSupply")
    .lean();

  // Get ledgers to find GSTIN and State
  const partyNames = new Set(vouchers.map(v => v.partyName));
  const ledgers = await Ledger.find({
    orgId,
    companyGuid,
    name: { $in: Array.from(partyNames) }
  })
    .select("name gstin state")
    .lean();
  
  const ledgerMap = new Map<string, { gstin?: string, state?: string }>();
  for (const l of ledgers) {
    ledgerMap.set(l.name, { gstin: l.gstin, state: l.state });
  }

  const b2b: Gstr1B2bRow[] = [];
  const b2cMap = new Map<string, Gstr1B2cRow>();
  const hsnMap = new Map<string, Gstr1HsnRow>();

  for (const v of vouchers) {
    const lInfo = ledgerMap.get(v.partyName) || {};
    const gstin = v.partyGstin || lInfo.gstin;
    const state = v.placeOfSupply || lInfo.state || "Unknown";

    const isB2B = !!gstin;

    if (isB2B) {
      let tVal = 0, iAmt = 0, cAmt = 0, sAmt = 0;
      for (const tb of v.taxBreakups || []) {
        tVal += tb.taxableValue;
        iAmt += tb.igstAmount;
        cAmt += tb.cgstAmount;
        sAmt += tb.sgstAmount;
      }
      b2b.push({
        gstin,
        partyName: v.partyName,
        invoiceNumber: v.voucherNumber,
        invoiceDate: v.date.toISOString().slice(0, 10),
        invoiceValue: v.amount,
        taxableValue: tVal,
        igstAmount: iAmt,
        cgstAmount: cAmt,
        sgstAmount: sAmt,
        state
      });
    } else {
      for (const tb of v.taxBreakups || []) {
        const key = `${state}|${tb.taxRate}`;
        const row = b2cMap.get(key) || {
          state,
          taxRate: tb.taxRate,
          taxableValue: 0,
          igstAmount: 0,
          cgstAmount: 0,
          sgstAmount: 0
        };
        row.taxableValue += tb.taxableValue;
        row.igstAmount += tb.igstAmount;
        row.cgstAmount += tb.cgstAmount;
        row.sgstAmount += tb.sgstAmount;
        b2cMap.set(key, row);
      }
    }

    // Process HSN Summary
    for (const tb of v.taxBreakups || []) {
      const hsn = tb.hsnCode?.trim() || "Unknown";
      const row = hsnMap.get(hsn) || {
        hsnCode: hsn,
        taxableValue: 0,
        igstAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0
      };
      row.taxableValue += tb.taxableValue;
      row.igstAmount += tb.igstAmount;
      row.cgstAmount += tb.cgstAmount;
      row.sgstAmount += tb.sgstAmount;
      hsnMap.set(hsn, row);
    }
  }

  return {
    b2b,
    b2c: Array.from(b2cMap.values()),
    hsnSummary: Array.from(hsnMap.values())
  };
}

export interface Gstr3bSummary {
  outwardTaxable: number;
  outwardIgst: number;
  outwardCgst: number;
  outwardSgst: number;

  itcEligibleIgst: number;
  itcEligibleCgst: number;
  itcEligibleSgst: number;
}

export async function gstr3bReport(
  tenantId: string,
  companyGuid: string,
  start: Date,
  end: Date
): Promise<Gstr3bSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  
  // Outward: Sales
  const sales = await Voucher.find({
    orgId,
    companyGuid,
    voucherType: "Sales",
    date: { $gte: start, $lte: end }
  })
    .select("taxBreakups")
    .lean();

  let outwardTaxable = 0, outwardIgst = 0, outwardCgst = 0, outwardSgst = 0;
  for (const v of sales) {
    for (const tb of v.taxBreakups || []) {
      outwardTaxable += tb.taxableValue;
      outwardIgst += tb.igstAmount;
      outwardCgst += tb.cgstAmount;
      outwardSgst += tb.sgstAmount;
    }
  }

  // Inward: Purchase
  const purchases = await Voucher.find({
    orgId,
    companyGuid,
    voucherType: "Purchase",
    date: { $gte: start, $lte: end }
  })
    .select("taxBreakups")
    .lean();

  let itcEligibleIgst = 0, itcEligibleCgst = 0, itcEligibleSgst = 0;
  for (const v of purchases) {
    for (const tb of v.taxBreakups || []) {
      itcEligibleIgst += tb.igstAmount;
      itcEligibleCgst += tb.cgstAmount;
      itcEligibleSgst += tb.sgstAmount;
    }
  }

  return {
    outwardTaxable,
    outwardIgst,
    outwardCgst,
    outwardSgst,
    itcEligibleIgst,
    itcEligibleCgst,
    itcEligibleSgst
  };
}

export interface TdsReportRow {
  sectionCode: string;
  deducteePan: string;
  partyName: string;
  taxableValue: number;
  tdsAmount: number;
  transactions: number;
}

export async function tdsReport(
  tenantId: string,
  companyGuid: string,
  start: Date,
  end: Date
): Promise<TdsReportRow[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    date: { $gte: start, $lte: end },
    "tdsBreakups.0": { $exists: true }
  })
    .select("partyName tdsBreakups")
    .lean();

  const partyNames = new Set<string>();
  vouchers.forEach(v => {
    v.tdsBreakups?.forEach(tb => partyNames.add(tb.ledgerName || v.partyName));
  });

  const ledgers = await Ledger.find({
    orgId,
    companyGuid,
    name: { $in: Array.from(partyNames) }
  })
    .select("name pan")
    .lean();

  const panMap = new Map<string, string>();
  for (const l of ledgers) {
    if (l.pan) panMap.set(l.name, l.pan);
  }

  const reportMap = new Map<string, TdsReportRow>();

  for (const v of vouchers) {
    for (const tb of v.tdsBreakups || []) {
      const party = tb.ledgerName || v.partyName;
      const pan = panMap.get(party) || "UNREGISTERED";
      const key = `${tb.sectionCode}|${pan}`;

      const row = reportMap.get(key) || {
        sectionCode: tb.sectionCode,
        deducteePan: pan,
        partyName: party,
        taxableValue: 0,
        tdsAmount: 0,
        transactions: 0
      };

      row.taxableValue += tb.taxableValue;
      row.tdsAmount += tb.tdsAmount;
      row.transactions += 1;
      
      reportMap.set(key, row);
    }
  }

  return Array.from(reportMap.values());
}

// ---------------------------------------------------------------------------
// Picker / list helpers (used by report pages to populate filters). All scoped
// by orgId + companyGuid so they can only ever list the caller's own data.
// ---------------------------------------------------------------------------

/** All ledger names for a company (for the ledger-statement picker). */
export async function listLedgerNames(
  tenantId: string,
  companyGuid: string
): Promise<string[]> {
  await connectToDatabase();
  const docs = await Ledger.find({ orgId: oid(tenantId), companyGuid })
    .select("name")
    .sort({ name: 1 })
    .lean();
  return docs.map((d) => d.name);
}

/** Bank-nature ledger names (classified via the group hierarchy). */
export async function listBankLedgerNamesByNature(
  tenantId: string,
  companyGuid: string
): Promise<string[]> {
  await connectToDatabase();
  const [classifier, docs] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find({ orgId: oid(tenantId), companyGuid }).select("name parent").lean(),
  ]);
  return docs
    .filter((l) => classifier.natureOf(l.parent) === "bank")
    .map((l) => l.name);
}

/** All group names for a company (for the GST tax-group picker). */
export async function listGroupNames(
  tenantId: string,
  companyGuid: string
): Promise<string[]> {
  await connectToDatabase();
  const docs = await TallyGroup.find({ orgId: oid(tenantId), companyGuid })
    .select("name")
    .sort({ name: 1 })
    .lean();
  return docs.map((d) => d.name);
}

/** Full ledger + voucher dump for a company (backup export). */
export async function exportCompanyData(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const [ledgers, vouchers] = await Promise.all([
    Ledger.find({ orgId, companyGuid }).lean(),
    Voucher.find({ orgId, companyGuid }).lean(),
  ]);
  return { ledgers, vouchers };
}
