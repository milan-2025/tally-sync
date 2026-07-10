import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, TallyGroup } from "@/lib/models";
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
export async function expenseReport(
  tenantId: string,
  companyGuid: string,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const leds = await classifiedLedgers(tenantId, companyGuid);
  const rows: AmountRow[] = leds
    .filter((l) => l.nature === "expense" && Math.round(l.cb * 100) !== 0)
    .map((l) => ({ name: l.name, parent: l.parent, amount: l.cb }))
    .sort((a, b) => b.amount - a.amount);
    
  const totalAmount = rows.reduce((s, r) => s + r.amount, 0);
  
  return { 
    rows: rows.slice(skip, skip + limit), 
    total: rows.length, 
    totalAmount 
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
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const filter = {
    orgId: oid(tenantId),
    companyGuid,
    voucherType: { $in: types },
  };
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

// --- Cash Book ---
export async function cashBook(
  tenantId: string,
  companyGuid: string,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const classifier = await loadGroupClassifier(tenantId, companyGuid);
  const ledgers = await Ledger.find({ orgId, companyGuid })
    .select("name parent openingBalance closingBalance")
    .lean();
  const cashLedgers = ledgers.filter((l) => classifier.natureOf(l.parent) === "cash");
  const cashLedgerNames = new Set(cashLedgers.map((l) => l.name));

  const openingBalance = cashLedgers.reduce((sum, l) => sum + l.openingBalance, 0);

  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    "entries.ledgerName": { $in: Array.from(cashLedgerNames) },
  })
    .select("date voucherNumber voucherType entries")
    .sort({ date: 1 })
    .lean();

  const rowsRaw = vouchers.map((v) => {
    const amount = v.entries
      .filter((e) => cashLedgerNames.has(e.ledgerName))
      .reduce((s, e) => s + e.amount, 0);
    return {
      date: v.date,
      voucherNumber: v.voucherNumber,
      voucherType: v.voucherType,
      particulars: getParticulars(v.entries, cashLedgerNames),
      amount,
    };
  });

  const rows = computeRunningBalance(openingBalance, rowsRaw);
  return {
    openingBalance,
    rows: rows.slice(skip, skip + limit),
    total: rows.length,
    closingBalance: rows.length > 0 ? rows[rows.length - 1].balance : openingBalance,
  };
}

// --- Bank Book ---
export async function bankBook(
  tenantId: string,
  companyGuid: string,
  filterLedger?: string,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const classifier = await loadGroupClassifier(tenantId, companyGuid);
  const ledgers = await Ledger.find({ orgId, companyGuid })
    .select("name parent openingBalance closingBalance")
    .lean();
  let bankLedgers = ledgers.filter((l) => classifier.natureOf(l.parent) === "bank");

  if (filterLedger) {
    bankLedgers = bankLedgers.filter((l) => l.name === filterLedger);
  }

  const bankLedgerNames = new Set(bankLedgers.map((l) => l.name));
  const openingBalance = bankLedgers.reduce((sum, l) => sum + l.openingBalance, 0);

  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    "entries.ledgerName": { $in: Array.from(bankLedgerNames) },
  })
    .select("date voucherNumber voucherType entries")
    .sort({ date: 1 })
    .lean();

  const rowsRaw = vouchers.map((v) => {
    const amount = v.entries
      .filter((e) => bankLedgerNames.has(e.ledgerName))
      .reduce((s, e) => s + e.amount, 0);
    return {
      date: v.date,
      voucherNumber: v.voucherNumber,
      voucherType: v.voucherType,
      particulars: getParticulars(v.entries, bankLedgerNames),
      amount,
    };
  });

  const rows = computeRunningBalance(openingBalance, rowsRaw);
  return {
    openingBalance,
    rows: rows.slice(skip, skip + limit),
    total: rows.length,
    closingBalance: rows.length > 0 ? rows[rows.length - 1].balance : openingBalance,
  };
}

// --- Ledger Statement ---
export async function ledgerStatement(
  tenantId: string,
  companyGuid: string,
  ledgerName: string,
  limit = 25,
  skip = 0
) {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const ledger = await Ledger.findOne({ orgId, companyGuid, name: ledgerName }).lean();
  if (!ledger) return { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  const targetNames = new Set([ledger.name]);

  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    "entries.ledgerName": ledgerName,
  })
    .select("date voucherNumber voucherType entries")
    .sort({ date: 1 })
    .lean();

  const rowsRaw = vouchers.map((v) => {
    const amount = v.entries
      .filter((e) => e.ledgerName === ledgerName)
      .reduce((s, e) => s + e.amount, 0);
    return {
      date: v.date,
      voucherNumber: v.voucherNumber,
      voucherType: v.voucherType,
      particulars: getParticulars(v.entries, targetNames),
      amount,
    };
  });

  const rows = computeRunningBalance(ledger.openingBalance, rowsRaw);
  return {
    openingBalance: ledger.openingBalance,
    rows: rows.slice(skip, skip + limit),
    total: rows.length,
    closingBalance: rows.length > 0 ? rows[rows.length - 1].balance : ledger.openingBalance,
  };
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
  taxGroupName: string = "Duties & Taxes"
): Promise<GstReportSummary> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const taxLedgers = await Ledger.find({ orgId, companyGuid, parent: taxGroupName })
    .select("name parent")
    .lean();
  const taxLedgerNames = new Set(taxLedgers.map((l) => l.name));

  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    "entries.ledgerName": { $in: Array.from(taxLedgerNames) },
  })
    .select("entries")
    .lean();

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
    Ledger.find({ orgId, companyGuid }).select("name parent closingBalance").lean(),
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
    const cb = l.closingBalance;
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
    .select("voucherType date voucherNumber partyName amount taxBreakups")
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

  for (const v of vouchers) {
    const lInfo = ledgerMap.get(v.partyName) || {};
    const gstin = lInfo.gstin;
    const state = lInfo.state || "Unknown";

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
  }

  return {
    b2b,
    b2c: Array.from(b2cMap.values())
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
