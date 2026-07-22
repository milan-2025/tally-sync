import mongoose from "mongoose";
import type { WriteVoucherPayload, VoucherKind } from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher } from "@/lib/models";
import { BankStatementRow } from "@/lib/models/bank-statement";
import { alterVoucherCommand } from "@/lib/repo/commands";
import { postingVoucherFlags } from "@/lib/repo/postings";

/**
 * Tenant-scoped data access for the Banking module (statement import + bank
 * reconciliation). Every query is filtered by `orgId` (and `companyGuid`) so
 * one org can never read or mutate another org's statement rows or vouchers.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface BankLedgerView {
  name: string;
  parent: string;
  closingBalance: number;
}

/** Bank ledgers for a company — those whose parent group name contains "Bank". */
export async function listBankLedgers(
  tenantId: string,
  companyGuid: string
): Promise<BankLedgerView[]> {
  await connectToDatabase();
  const docs = await Ledger.find({
    orgId: oid(tenantId),
    companyGuid,
    parent: { $regex: /Bank/i },
  })
    .sort({ name: 1 })
    .lean();
  return docs.map((l) => ({
    name: l.name,
    parent: l.parent,
    closingBalance: l.closingBalance,
  }));
}

/** Bank ledger names only (for pickers). */
export async function listBankLedgerNames(
  tenantId: string,
  companyGuid: string
): Promise<string[]> {
  const ledgers = await listBankLedgers(tenantId, companyGuid);
  return ledgers.map((l) => l.name);
}

export interface ReconcileStatementRow {
  _id: string;
  date: string;
  description: string;
  refNumber: string;
  withdrawal: number;
  deposit: number;
  balance: number;
}

export interface ReconcileVoucherRow {
  _id: string;
  date: string;
  voucherType: string;
  voucherNumber: string;
  partyName: string;
  amount: number;
  instrumentNumber: string;
  narration: string;
}

/**
 * Everything the reconcile screen needs for one bank ledger: unreconciled
 * statement rows + vouchers touching that ledger that still lack a bankers'
 * date. Both scoped to the org's active company.
 */
export async function getReconcileView(
  tenantId: string,
  companyGuid: string,
  ledgerName: string
): Promise<{ statementRows: ReconcileStatementRow[]; vouchers: ReconcileVoucherRow[] }> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const statementDocs = await BankStatementRow.find({
    orgId,
    companyGuid,
    bankLedgerName: ledgerName,
    status: "unreconciled",
  })
    .sort({ date: 1 })
    .lean();

  const statementRows: ReconcileStatementRow[] = statementDocs.map((r) => ({
    _id: r._id.toString(),
    date: r.date.toISOString(),
    description: r.description,
    refNumber: r.refNumber,
    withdrawal: r.withdrawal,
    deposit: r.deposit,
    balance: r.balance,
  }));

  const rawVouchers = await Voucher.find({
    orgId,
    companyGuid,
    "entries.ledgerName": ledgerName,
    // Optional/cancelled vouchers never hit the bank — offering them for
    // reconciliation would only create false matches.
    ...postingVoucherFlags(),
  })
    .sort({ date: 1 })
    .lean();

  const vouchers: ReconcileVoucherRow[] = rawVouchers
    .filter((v) => {
      const entry = v.entries.find((e) => e.ledgerName === ledgerName);
      if (!entry) return false;
      // Unreconciled if it has NO bankAllocations, or any allocation lacks a bankers' date.
      if (!entry.bankAllocations || entry.bankAllocations.length === 0) return true;
      return entry.bankAllocations.some((a) => !a.bankersDate);
    })
    .map((v) => {
      const entry = v.entries.find((e) => e.ledgerName === ledgerName)!;
      return {
        _id: v._id.toString(),
        date: v.date.toISOString().slice(0, 10),
        voucherType: v.voucherType,
        voucherNumber: v.voucherNumber,
        partyName: v.partyName,
        amount: entry.amount, // Positive = Dr (deposit), Negative = Cr (withdrawal)
        instrumentNumber: entry.bankAllocations?.[0]?.instrumentNumber || "",
        narration: v.narration,
      };
    });

  return { statementRows, vouchers };
}

/** Bulk-insert imported bank statement rows for the org's active company. */
export async function insertBankStatementRows(
  tenantId: string,
  companyGuid: string,
  bankLedgerName: string,
  rows: {
    date: string;
    description: string;
    refNumber: string;
    withdrawal: number;
    deposit: number;
    balance: number;
  }[]
): Promise<number> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const docs = rows.map((r) => ({
    orgId,
    companyGuid,
    bankLedgerName,
    date: new Date(r.date),
    description: r.description,
    refNumber: r.refNumber,
    withdrawal: r.withdrawal,
    deposit: r.deposit,
    balance: r.balance,
    status: "unreconciled" as const,
  }));
  const inserted = await BankStatementRow.insertMany(docs);
  return inserted.length;
}

/**
 * Apply a set of statement↔voucher matches: mark each statement row reconciled
 * and queue a `voucher.alter` that stamps the bankers' date on the matching
 * bank line. Every lookup is scoped by `orgId` + `companyGuid`, so a caller can
 * never reconcile against another org's rows/vouchers even with a guessed id.
 */
export async function submitReconciliation(
  tenantId: string,
  userId: string,
  companyGuid: string,
  bankLedgerName: string,
  reconciliations: { statementId: string; voucherId: string; bankersDate: string }[]
): Promise<{ matched: number }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  let matched = 0;

  for (const rec of reconciliations) {
    // Fetch the voucher first, scoped to this org + company. If it isn't ours,
    // skip entirely — do not touch the statement row either.
    const voucher = await Voucher.findOne({
      _id: oid(rec.voucherId),
      orgId,
      companyGuid,
    }).lean();
    if (!voucher) continue;

    // Mark the statement row reconciled — scoped, so a foreign id matches nothing.
    const stmtUpdate = await BankStatementRow.updateOne(
      { _id: oid(rec.statementId), orgId, companyGuid },
      { $set: { status: "reconciled", matchedVoucherId: voucher._id } }
    );
    if (stmtUpdate.matchedCount === 0) continue;

    const updatedLines = voucher.entries.map((entry) => {
      if (entry.ledgerName === bankLedgerName) {
        let allocs =
          entry.bankAllocations && entry.bankAllocations.length > 0
            ? [...entry.bankAllocations]
            : [
                {
                  date: voucher.date.toISOString().slice(0, 10),
                  instrumentDate: voucher.date.toISOString().slice(0, 10),
                  instrumentNumber: "Reconciled",
                  transactionType: "Cheque/DD",
                  amount: entry.amount,
                },
              ];
        allocs = allocs.map((a) => ({ ...a, bankersDate: rec.bankersDate }));
        return { ...entry, bankAllocations: allocs };
      }
      return entry;
    });

    const payload: WriteVoucherPayload = {
      voucherKind: voucher.voucherType as VoucherKind,
      tallyGuid: voucher.tallyGuid,
      voucherNumber: voucher.voucherNumber,
      date: voucher.date.toISOString().slice(0, 10),
      narration: voucher.narration,
      lines: updatedLines.map((l) => ({
        ledgerName: l.ledgerName,
        drCr: l.amount > 0 ? ("dr" as const) : ("cr" as const),
        amount: Math.abs(l.amount),
        bankAllocations: l.bankAllocations,
      })),
    };

    await alterVoucherCommand(tenantId, userId, companyGuid, payload);
    matched += 1;
  }

  return { matched };
}
