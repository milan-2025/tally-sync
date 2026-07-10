import mongoose from "mongoose";
import { randomUUID } from "crypto";
import type { WriteVoucherPayload } from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, Counter } from "@/lib/models";
import { resolveFinancialYear } from "@/lib/repo/financial-years";

/**
 * STANDALONE accounting engine (see STANDALONE-GUIDE.md §2).
 *
 * The app — not Tally — is the source of truth. Postings (`Voucher.entries[]`)
 * ARE the general ledger; balances are derived from them. `postVoucher()` is the
 * single write path: it validates double-entry, checks referential integrity,
 * assigns a voucher number, and inserts the voucher immediately (no queue, no
 * connector, no `pending` state).
 *
 * NOTE: this module is additive. Existing forms still use the command queue until
 * Phase 1 wiring flips them over; nothing here removes or changes that yet.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

// ---------------------------------------------------------------------------
// Balances derived from postings
// ---------------------------------------------------------------------------

export interface ComputedBalance {
  name: string;
  parent: string;
  balance: number; // Dr-positive, Cr-negative (our convention)
}

/**
 * Cumulative (as-at) balance for every ledger:
 *   balance = openingBalance + Σ(entry amounts for vouchers dated ≤ asOf)
 *
 * With no `asOf` it's the all-time balance ("now"). With `asOf` set to a year-end
 * it's the closing balance for that year — and because it's cumulative, that same
 * figure is the opening for the next year (carry-forward is implicit; no per-year
 * opening-balance store needed).
 */
export async function computeLedgerBalances(
  tenantId: string,
  companyGuid: string,
  asOf?: Date
): Promise<ComputedBalance[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const match: Record<string, unknown> = { orgId, companyGuid };
  if (asOf) match.date = { $lte: asOf };

  const [ledgers, sums] = await Promise.all([
    Ledger.find({ orgId, companyGuid })
      .select("name parent openingBalance")
      .lean(),
    Voucher.aggregate<{ _id: string; total: number }>([
      { $match: match },
      { $unwind: "$entries" },
      { $group: { _id: "$entries.ledgerName", total: { $sum: "$entries.amount" } } },
    ]),
  ]);

  const movement = new Map<string, number>();
  for (const s of sums) movement.set(s._id, s.total);

  return ledgers.map((l) => ({
    name: l.name,
    parent: l.parent,
    balance: l.openingBalance + (movement.get(l.name) ?? 0),
  }));
}

/**
 * Net movement per ledger WITHIN a period (no opening balance). This is what a
 * P&L needs: income/expense activity for a single financial year, which "resets"
 * each year simply because we only sum entries dated in [start, end].
 */
export async function computePeriodMovements(
  tenantId: string,
  companyGuid: string,
  start: Date,
  end: Date
): Promise<ComputedBalance[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const [ledgers, sums] = await Promise.all([
    Ledger.find({ orgId, companyGuid }).select("name parent").lean(),
    Voucher.aggregate<{ _id: string; total: number }>([
      { $match: { orgId, companyGuid, date: { $gte: start, $lte: end } } },
      { $unwind: "$entries" },
      { $group: { _id: "$entries.ledgerName", total: { $sum: "$entries.amount" } } },
    ]),
  ]);

  const movement = new Map<string, number>();
  for (const s of sums) movement.set(s._id, s.total);

  return ledgers.map((l) => ({
    name: l.name,
    parent: l.parent,
    balance: movement.get(l.name) ?? 0,
  }));
}

/** Computed balances as a `name → balance` map (as-at `asOf`, or all-time). */
export async function computeBalanceMap(
  tenantId: string,
  companyGuid: string,
  asOf?: Date
): Promise<Map<string, number>> {
  const balances = await computeLedgerBalances(tenantId, companyGuid, asOf);
  return new Map(balances.map((b) => [b.name, b.balance]));
}

/** Net movement per ledger within a period, as a `name → amount` map. */
export async function computeMovementMap(
  tenantId: string,
  companyGuid: string,
  start: Date,
  end: Date
): Promise<Map<string, number>> {
  const movements = await computePeriodMovements(tenantId, companyGuid, start, end);
  return new Map(movements.map((m) => [m.name, m.balance]));
}

/** Balance of a single ledger by name (opening + movement). */
export async function computeLedgerBalance(
  tenantId: string,
  companyGuid: string,
  ledgerName: string
): Promise<number> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const [ledger, agg] = await Promise.all([
    Ledger.findOne({ orgId, companyGuid, name: ledgerName })
      .select("openingBalance")
      .lean(),
    Voucher.aggregate<{ total: number }>([
      { $match: { orgId, companyGuid, "entries.ledgerName": ledgerName } },
      { $unwind: "$entries" },
      { $match: { "entries.ledgerName": ledgerName } },
      { $group: { _id: null, total: { $sum: "$entries.amount" } } },
    ]),
  ]);
  if (!ledger) return 0;
  return ledger.openingBalance + (agg[0]?.total ?? 0);
}

// ---------------------------------------------------------------------------
// The posting service — the single standalone write path
// ---------------------------------------------------------------------------

/**
 * Atomically bump and return the next number for a book, scoped to voucher type
 * AND financial year, e.g. `PAY/2025-26/0001`. Numbering restarts each year.
 */
async function nextVoucherNumber(
  orgId: mongoose.Types.ObjectId,
  companyGuid: string,
  voucherType: string,
  fyLabel: string
): Promise<string> {
  const doc = await Counter.findOneAndUpdate(
    { orgId, companyGuid, key: `${voucherType}|${fyLabel}` },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  const seq = doc?.seq ?? 1;
  const prefix = voucherType
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .toUpperCase(); // "Debit Note" -> "DN", "Payment" -> "P"
  return `${prefix}/${fyLabel}/${String(seq).padStart(4, "0")}`;
}

export interface PostVoucherResult {
  ok: boolean;
  voucherId?: string;
  voucherNumber?: string;
  error?: string;
}

/**
 * Validate + post a voucher straight into the book (standalone). Amounts on
 * `entries` are stored Dr-positive / Cr-negative so a balanced voucher sums to 0.
 */
export async function postVoucher(
  tenant: { orgId: string },
  companyGuid: string,
  payload: WriteVoucherPayload
): Promise<PostVoucherResult> {
  await connectToDatabase();
  const orgId = oid(tenant.orgId);

  const lines = payload.lines ?? [];
  if (lines.length === 0) return { ok: false, error: "Voucher has no lines." };

  // 1. Double-entry must balance.
  const dr = lines.filter((l) => l.drCr === "dr").reduce((s, l) => s + l.amount, 0);
  const cr = lines.filter((l) => l.drCr === "cr").reduce((s, l) => s + l.amount, 0);
  if (Math.round((dr - cr) * 100) !== 0) {
    return { ok: false, error: `Debit (${dr}) and credit (${cr}) must be equal.` };
  }

  // 2. Referential integrity: every ledger must exist in this book.
  const names = Array.from(new Set(lines.map((l) => l.ledgerName)));
  const existing = await Ledger.find({ orgId, companyGuid, name: { $in: names } })
    .select("name")
    .lean();
  const existingNames = new Set(existing.map((l) => l.name));
  const missing = names.filter((n) => !existingNames.has(n));
  if (missing.length > 0) {
    return { ok: false, error: `Ledger(s) do not exist: ${missing.join(", ")}` };
  }

  // 3. The voucher's financial year must exist and be open (period lock).
  const voucherDate = new Date(payload.date);
  const fy = await resolveFinancialYear(tenant.orgId, companyGuid, voucherDate);
  if (fy.status === "closed") {
    return { ok: false, error: `Financial year ${fy.label} is closed for posting.` };
  }

  // 4. Assign a voucher number (scoped to type + financial year).
  const voucherType = payload.voucherKind;
  const voucherNumber = payload.voucherNumber?.trim()
    ? payload.voucherNumber.trim()
    : await nextVoucherNumber(orgId, companyGuid, voucherType, fy.label);

  // 5. Insert. Store entries in our Dr-positive convention.
  const entries = lines.map((l) => ({
    ledgerName: l.ledgerName,
    amount: l.drCr === "dr" ? l.amount : -l.amount,
    ...(l.bankAllocations ? { bankAllocations: l.bankAllocations } : {}),
  }));

  try {
    const created = await Voucher.create({
      orgId,
      companyGuid,
      tallyGuid: `app:${randomUUID()}`, // app-generated identity (no Tally)
      date: new Date(payload.date),
      voucherType,
      voucherNumber,
      partyName: "",
      amount: dr,
      narration: payload.narration ?? "",
      alterId: 0,
      entries,
      ...(payload.items ? { items: payload.items } : {}),
      ...(payload.itemLedger ? { itemLedger: payload.itemLedger } : {}),
      ...(payload.unit ? { unit: payload.unit } : {}),
      ...(payload.taxBreakups ? { taxBreakups: payload.taxBreakups } : {}),
      ...(payload.tdsBreakups ? { tdsBreakups: payload.tdsBreakups } : {}),
      ...(payload.partyGstin ? { partyGstin: payload.partyGstin } : {}),
      ...(payload.placeOfSupply ? { placeOfSupply: payload.placeOfSupply } : {}),
    });
    return { ok: true, voucherId: created._id.toString(), voucherNumber };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
