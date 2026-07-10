import mongoose from "mongoose";
import { randomUUID } from "crypto";
import type { WriteLedgerPayload } from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { TallyCompany, TallyGroup, Ledger } from "@/lib/models";
import { ensureCurrentFinancialYear } from "@/lib/repo/financial-years";

/**
 * STANDALONE masters (Phase 2). The app owns its own companies (books), chart of
 * accounts (groups), and ledgers — created directly, no connector/command queue.
 *
 * Groups are stored in the existing `TallyGroup` collection (reused as the app's
 * group store), so the classifier (lib/repo/groups.ts), the GST page, and
 * listGroupInfo keep working unchanged. Phase 5 renames these Tally-legacy names.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

interface SeedGroup {
  name: string;
  parent: string; // "" = primary/root
  isRevenue: boolean; // P&L (income/expense) vs balance-sheet
  isDeemedPositive: boolean; // debit-nature (asset/expense) vs credit-nature
}

/**
 * The standard Indian (Tally-style) chart of accounts: 15 primary groups + 13
 * common sub-groups. Names match the classifier's roots exactly (Cash-in-Hand,
 * Bank Accounts, Sundry Debtors/Creditors, Bank OD A/c) so nature detection works
 * out of the box. Seeded on every new company.
 */
export const DEFAULT_CHART_OF_ACCOUNTS: SeedGroup[] = [
  // --- Primary groups ---
  { name: "Capital Account", parent: "", isRevenue: false, isDeemedPositive: false },
  { name: "Current Assets", parent: "", isRevenue: false, isDeemedPositive: true },
  { name: "Current Liabilities", parent: "", isRevenue: false, isDeemedPositive: false },
  { name: "Fixed Assets", parent: "", isRevenue: false, isDeemedPositive: true },
  { name: "Investments", parent: "", isRevenue: false, isDeemedPositive: true },
  { name: "Loans (Liability)", parent: "", isRevenue: false, isDeemedPositive: false },
  { name: "Branch / Divisions", parent: "", isRevenue: false, isDeemedPositive: false },
  { name: "Misc. Expenses (ASSET)", parent: "", isRevenue: false, isDeemedPositive: true },
  { name: "Suspense A/c", parent: "", isRevenue: false, isDeemedPositive: false },
  { name: "Sales Accounts", parent: "", isRevenue: true, isDeemedPositive: false },
  { name: "Purchase Accounts", parent: "", isRevenue: true, isDeemedPositive: true },
  { name: "Direct Incomes", parent: "", isRevenue: true, isDeemedPositive: false },
  { name: "Direct Expenses", parent: "", isRevenue: true, isDeemedPositive: true },
  { name: "Indirect Incomes", parent: "", isRevenue: true, isDeemedPositive: false },
  { name: "Indirect Expenses", parent: "", isRevenue: true, isDeemedPositive: true },
  // --- Sub-groups ---
  { name: "Reserves & Surplus", parent: "Capital Account", isRevenue: false, isDeemedPositive: false },
  { name: "Bank Accounts", parent: "Current Assets", isRevenue: false, isDeemedPositive: true },
  { name: "Cash-in-Hand", parent: "Current Assets", isRevenue: false, isDeemedPositive: true },
  { name: "Deposits (Asset)", parent: "Current Assets", isRevenue: false, isDeemedPositive: true },
  { name: "Loans & Advances (Asset)", parent: "Current Assets", isRevenue: false, isDeemedPositive: true },
  { name: "Stock-in-Hand", parent: "Current Assets", isRevenue: false, isDeemedPositive: true },
  { name: "Sundry Debtors", parent: "Current Assets", isRevenue: false, isDeemedPositive: true },
  { name: "Duties & Taxes", parent: "Current Liabilities", isRevenue: false, isDeemedPositive: false },
  { name: "Provisions", parent: "Current Liabilities", isRevenue: false, isDeemedPositive: false },
  { name: "Sundry Creditors", parent: "Current Liabilities", isRevenue: false, isDeemedPositive: false },
  { name: "Bank OD A/c", parent: "Loans (Liability)", isRevenue: false, isDeemedPositive: false },
  { name: "Secured Loans", parent: "Loans (Liability)", isRevenue: false, isDeemedPositive: false },
  { name: "Unsecured Loans", parent: "Loans (Liability)", isRevenue: false, isDeemedPositive: false },
];

/**
 * Create an app-owned company (book) and seed its chart of accounts. Makes it the
 * org's active company. Returns the generated companyGuid.
 */
export async function createCompany(
  tenantId: string,
  name: string
): Promise<{ ok: true; companyGuid: string } | { ok: false; error: string }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const companyName = name.trim();
  if (!companyName) return { ok: false, error: "Company name is required." };

  const companyGuid = `app:${randomUUID()}`;

  // New company becomes the active one.
  await TallyCompany.updateMany({ orgId }, { $set: { isActive: false } });
  await TallyCompany.create({ orgId, companyGuid, companyName, isActive: true });

  // Seed the default chart of accounts (idempotent by deterministic tallyGuid).
  await TallyGroup.bulkWrite(
    DEFAULT_CHART_OF_ACCOUNTS.map((g) => ({
      updateOne: {
        filter: { orgId, companyGuid, tallyGuid: `appgrp:${g.name}` },
        update: {
          $set: {
            name: g.name,
            parent: g.parent,
            isRevenue: g.isRevenue,
            isDeemedPositive: g.isDeemedPositive,
            alterId: 0,
            updatedAt: new Date(),
          },
          $setOnInsert: { orgId, companyGuid, tallyGuid: `appgrp:${g.name}` },
        },
        upsert: true,
      },
    })),
    { ordered: false }
  );

  // Seed the current financial year so numbering + period-lock work immediately.
  await ensureCurrentFinancialYear(tenantId, companyGuid);

  return { ok: true, companyGuid };
}

/** Create a ledger (master) directly in a book. Names are unique per book. */
export async function createLedger(
  tenantId: string,
  companyGuid: string,
  payload: WriteLedgerPayload
): Promise<{ ok: true; ledgerId: string } | { ok: false; error: string }> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const company = await TallyCompany.findOne({ orgId, companyGuid }).lean();
  if (!company) return { ok: false, error: "Unknown company" };

  const name = payload.name.trim();
  if (!name) return { ok: false, error: "Ledger name is required." };
  const parent = payload.parent.trim();
  if (!parent) return { ok: false, error: "A group is required." };

  const exists = await Ledger.findOne({ orgId, companyGuid, name }).lean();
  if (exists) return { ok: false, error: `A ledger named "${name}" already exists.` };

  const opening = payload.openingBalance ?? 0;
  const created = await Ledger.create({
    orgId,
    companyGuid,
    tallyGuid: `app:${randomUUID()}`,
    name,
    parent,
    openingBalance: opening,
    closingBalance: opening, // legacy field; reads use computed balances now
    alterId: 0,
    ...(payload.pan ? { pan: payload.pan } : {}),
    ...(payload.gstin ? { gstin: payload.gstin } : {}),
    ...(payload.state ? { state: payload.state } : {}),
  });
  return { ok: true, ledgerId: created._id.toString() };
}

import { Voucher } from "@/lib/models";

/** Delete a ledger. Fails if the ledger has any posted vouchers or an opening balance. */
export async function deleteLedger(
  tenantId: string,
  companyGuid: string,
  ledgerId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const ledger = await Ledger.findOne({ _id: oid(ledgerId), orgId, companyGuid }).lean();
  if (!ledger) return { ok: false, error: "Ledger not found." };

  if (ledger.openingBalance !== 0) {
    return { ok: false, error: "Cannot delete a ledger with an opening balance." };
  }

  const usageCount = await Voucher.countDocuments({
    orgId,
    companyGuid,
    "entries.ledgerName": ledger.name,
  });

  if (usageCount > 0) {
    return { ok: false, error: "Cannot delete this ledger as it is used in posted vouchers." };
  }

  await Ledger.deleteOne({ _id: oid(ledgerId), orgId, companyGuid });
  return { ok: true };
}

export interface RecentLedger {
  id: string;
  name: string;
  parent: string;
  openingBalance: number;
}

/** Recently created ledgers for a book (newest first). */
export async function listRecentLedgers(
  tenantId: string,
  companyGuid: string,
  limit = 25
): Promise<RecentLedger[]> {
  await connectToDatabase();
  const docs = await Ledger.find({ orgId: oid(tenantId), companyGuid })
    .select("name parent openingBalance")
    .sort({ _id: -1 })
    .limit(limit)
    .lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    name: d.name,
    parent: d.parent,
    openingBalance: d.openingBalance,
  }));
}
