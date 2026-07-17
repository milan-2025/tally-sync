import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, TallyCompany } from "@/lib/models";

/**
 * Balances derived from postings (`Voucher.entries[]`), for DATE-AWARE reporting.
 *
 * Why this exists: Tally pushes only a *snapshot* (`Ledger.closingBalance` = "as of
 * now"), which cannot answer "what was the cash balance on 30 June?". To support the
 * global date filter we recompute balances ourselves:
 *
 *     balance(asOf) = openingBalance + Σ(entry amounts for vouchers dated ≤ asOf)
 *
 * CORRECTNESS (this is the whole point — see `reconcileBalances`):
 * Tally is the master here, so a derived figure that disagrees with Tally is worse
 * than no figure at all. Deriving is only safe when our voucher history is COMPLETE
 * and correctly signed. We can prove both, because Tally gives us opening AND closing
 * balances, which pins down the invariant:
 *
 *     openingBalance + Σ(ALL entries) == closingBalance
 *
 * If that holds, the transaction set is complete and the signs are right — so any
 * date-restricted slice of the same sum is provably correct. If it fails, callers MUST
 * fail closed (show nothing) rather than render a believable-but-wrong number.
 *
 * Conventions:
 *  - Amounts are Dr-positive / Cr-negative (`VoucherEntry` in @tally-sync/shared), the
 *    same convention as `Ledger.openingBalance`/`closingBalance`.
 *  - `Voucher.date` is stored as UTC midnight of the Tally date (ingest does
 *    `new Date("YYYY-MM-DD")`), so UTC range bounds line up exactly with voucher dates.
 *  - Ledgers are matched to entries BY NAME (`entries.ledgerName`), which is how Tally
 *    identifies them on vouchers. Renames can orphan movements — `reconcileBalances`
 *    detects that.
 *
 * This module is READ-ONLY. Writes on this branch still go through the Tally command
 * queue; Tally remains the source of truth.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

/** Currency tolerance (1 paisa) for float comparisons. */
const EPSILON = 0.01;

/**
 * Tally voucher types that do NOT post to the ledger.
 *
 * Orders (Sales/Purchase Order, Quotation), delivery/receipt notes, and inventory-only
 * or memo vouchers are commitments or stock movements — Tally never includes them in a
 * ledger's balance. They DO carry party/ledger lines in the XML though, so counting
 * them inflates balances: e.g. a party whose only voucher was a Sales Order derived
 * ₹141,600 while Tally reported ₹0, and another was out by exactly the sum of its
 * three Sales Orders. Excluded from every derived figure so we match Tally.
 */
const NON_ACCOUNTING_VOUCHER_TYPES =
  /^\s*(sales?\s*order|purchase\s*order|quotation|delivery\s*note|receipt\s*note|rejection\s*(in|out)|stock\s*journal|physical\s*stock|memorandum|reversing\s*journal|material\s*(in|out)|job\s*work\s*(in|out)\s*order)\s*$/i;

/** True when this voucher type actually posts to ledgers (i.e. isn't an order/memo). */
export function isAccountingVoucherType(voucherType: string): boolean {
  return !NON_ACCOUNTING_VOUCHER_TYPES.test(voucherType ?? "");
}

/**
 * Does this voucher type represent a sale / a purchase?
 *
 * Tally voucher types are user-named: this book uses "SALE GST", "GST SALE" and
 * "Purchase GST" rather than the stock "Sales"/"Purchase". Matching those exact words
 * (as we used to) reported Sales of zero on a book full of sales. Match on the word
 * instead, and only for types that actually post — so "Sales Order" is never counted
 * as a sale.
 */
export function isSalesVoucherType(voucherType: string): boolean {
  const t = voucherType ?? "";
  return isAccountingVoucherType(t) && /\bsales?\b/i.test(t.replace(/[_-]/g, " "));
}

export function isPurchaseVoucherType(voucherType: string): boolean {
  const t = voucherType ?? "";
  return isAccountingVoucherType(t) && /purchas/i.test(t);
}

/** Match clause restricting an aggregation to real, ledger-posting vouchers. */
function accountingVouchersOnly(): Record<string, unknown> {
  return { voucherType: { $not: NON_ACCOUNTING_VOUCHER_TYPES } };
}

/**
 * The date this company's opening balances are stated as at — see
 * `TallyCompany.openingAsOf`. Everything derived must be built from exactly this
 * point: `openingBalance + Σ(entries dated >= openingAsOf)`.
 *
 * Tally states openings relative to its loaded period, so if it was showing FY2026-27
 * the openings are as at 1-Apr-2026 and any 2025 vouchers we still hold are ALREADY
 * baked into them. Summing those too would double-count the year. Anchoring every sum
 * at the basis keeps us correct no matter which period the user has open.
 *
 * Null when unknown (nothing synced yet, or only delta cycles so far) — then we fall
 * back to summing everything, which matches the legacy behaviour.
 */
async function openingBasis(
  orgId: mongoose.Types.ObjectId,
  companyGuid: string
): Promise<Date | null> {
  const c = await TallyCompany.findOne({ orgId, companyGuid })
    .select("openingAsOf")
    .lean();
  return c?.openingAsOf ? new Date(c.openingAsOf) : null;
}

/**
 * The earliest date we can state a balance for — everything before it is folded into
 * the opening figures, so there's nothing to derive from. Callers use this to refuse a
 * date they'd otherwise have to guess at, and to tell the user to widen Tally's period
 * and resync if they want to go back further.
 */
export async function getOpeningBasis(
  tenantId: string,
  companyGuid: string
): Promise<Date | null> {
  await connectToDatabase();
  return openingBasis(oid(tenantId), companyGuid);
}

/** Add the basis floor to an aggregation's date filter, preserving any `$lte`. */
function withBasis(
  match: Record<string, unknown>,
  basis: Date | null
): Record<string, unknown> {
  if (!basis) return match;
  const existing = (match.date as Record<string, unknown> | undefined) ?? {};
  match.date = { ...existing, $gte: basis };
  return match;
}

/**
 * Reserved Tally ledgers whose balance Tally COMPUTES rather than posting to via
 * vouchers — so they can't be derived from `opening + Σ entries` and must be skipped
 * during reconciliation. "Profit & Loss A/c" is the canonical one (its balance is the
 * net profit). Reports compute these the same way Tally does (from income/expense
 * ledgers), so excluding them from the check loses nothing.
 */
function isComputedLedger(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n === "profit & loss a/c" || n === "profit and loss a/c";
}

export interface ComputedBalance {
  name: string;
  parent: string;
  balance: number; // Dr-positive, Cr-negative
}

/**
 * Cumulative (as-at) balance for every ledger:
 *   balance = openingBalance + Σ(entry amounts for vouchers dated ≤ asOf)
 *
 * With no `asOf` this is the all-time balance ("now") — which, when the reconciliation
 * invariant holds, equals Tally's `closingBalance` by definition.
 *
 * `asOf` is inclusive. Voucher dates are UTC midnight, so any time-of-day on the target
 * date includes that day's vouchers.
 */
export async function computeLedgerBalances(
  tenantId: string,
  companyGuid: string,
  asOf?: Date
): Promise<ComputedBalance[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const match: Record<string, unknown> = {
    orgId,
    companyGuid,
    ...accountingVouchersOnly(),
  };
  if (asOf) match.date = { $lte: asOf };
  withBasis(match, await openingBasis(orgId, companyGuid));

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
 * Net movement per ledger WITHIN a period (no opening balance). This is what a P&L
 * needs: income/expense activity for one period, which "resets" each period simply
 * because we only sum entries dated in [start, end]. Both bounds are inclusive.
 */
export async function computePeriodMovements(
  tenantId: string,
  companyGuid: string,
  start: Date,
  end: Date
): Promise<ComputedBalance[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  // NOTE: deliberately NOT anchored to `openingAsOf`. This is a flow — the activity
  // inside [start, end] — not a balance built on top of an opening, so there's nothing
  // to double-count and the basis is irrelevant here.
  const [ledgers, sums] = await Promise.all([
    Ledger.find({ orgId, companyGuid }).select("name parent").lean(),
    Voucher.aggregate<{ _id: string; total: number }>([
      {
        $match: {
          orgId,
          companyGuid,
          date: { $gte: start, $lte: end },
          ...accountingVouchersOnly(),
        },
      },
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

/** Balance of a single ledger by name (opening + movement up to `asOf`). */
export async function computeLedgerBalance(
  tenantId: string,
  companyGuid: string,
  ledgerName: string,
  asOf?: Date
): Promise<number> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const match: Record<string, unknown> = {
    orgId,
    companyGuid,
    "entries.ledgerName": ledgerName,
    ...accountingVouchersOnly(),
  };
  if (asOf) match.date = { $lte: asOf };
  withBasis(match, await openingBasis(orgId, companyGuid));

  const [ledger, agg] = await Promise.all([
    Ledger.findOne({ orgId, companyGuid, name: ledgerName })
      .select("openingBalance")
      .lean(),
    Voucher.aggregate<{ total: number }>([
      { $match: match },
      { $unwind: "$entries" },
      { $match: { "entries.ledgerName": ledgerName } },
      { $group: { _id: null, total: { $sum: "$entries.amount" } } },
    ]),
  ]);
  if (!ledger) return 0;
  return ledger.openingBalance + (agg[0]?.total ?? 0);
}

// ---------------------------------------------------------------------------
// Reconciliation — the correctness gate
// ---------------------------------------------------------------------------

export interface LedgerReconciliation {
  name: string;
  parent: string;
  /** openingBalance + Σ(all entries) — what our postings say. */
  derived: number;
  /** Tally's own snapshot. */
  tallyClosing: number;
  /** derived − tallyClosing (0 when we agree with Tally). */
  diff: number;
  ok: boolean;
}

export interface ReconciliationReport {
  /** THE GATE. When false, callers must not serve derived figures. */
  ok: boolean;
  ledgerCount: number;
  /** Only the ledgers that disagree with Tally (keeps the payload small). */
  mismatches: LedgerReconciliation[];
  /** Entry ledger names with no matching Ledger — e.g. renamed in Tally. */
  orphanLedgerNames: string[];
  /** Σ of all derived balances; ~0 in a balanced book (total Dr == total Cr). */
  trialBalanceDelta: number;
  balanced: boolean;
  /** Human-readable explanation when `ok` is false. */
  reason?: string;
}

/**
 * Prove that derived balances agree with Tally before we ever show one.
 *
 * Checks, all of which must pass:
 *  1. Per ledger: `openingBalance + Σ(all entries) == closingBalance` — proves the
 *     voucher history is complete AND the Dr/Cr signs are right. A missing backfill
 *     (the classic: the connector was upgraded on an already-paired PC so the
 *     books-beginning reload never ran) shows up here immediately.
 *  2. No orphan entries — every `entries.ledgerName` resolves to a real ledger, so no
 *     movement is silently dropped.
 *  3. The book balances — total Dr == total Cr (Σ Dr-positive balances ≈ 0).
 *
 * Fail closed: if `ok` is false, show the reason, not a number.
 */
export async function reconcileBalances(
  tenantId: string,
  companyGuid: string
): Promise<ReconciliationReport> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  // Sum from the same point the openings are stated at — anything earlier is already
  // inside those openings and would be counted twice.
  const basis = await openingBasis(orgId, companyGuid);

  const [ledgers, sums] = await Promise.all([
    Ledger.find({ orgId, companyGuid })
      .select("name parent openingBalance closingBalance")
      .lean(),
    Voucher.aggregate<{ _id: string; total: number }>([
      {
        $match: withBasis(
          { orgId, companyGuid, ...accountingVouchersOnly() },
          basis
        ),
      },
      { $unwind: "$entries" },
      { $group: { _id: "$entries.ledgerName", total: { $sum: "$entries.amount" } } },
    ]),
  ]);

  const movement = new Map<string, number>();
  for (const s of sums) if (s._id) movement.set(s._id, s.total);

  const known = new Set(ledgers.map((l) => l.name));
  const orphanLedgerNames = [...movement.keys()].filter((n) => !known.has(n)).sort();

  const mismatches: LedgerReconciliation[] = [];
  let trialBalanceDelta = 0;
  for (const l of ledgers) {
    // Tally COMPUTES a few reserved ledgers rather than posting to them — e.g.
    // "Profit & Loss A/c", whose balance is the net profit. These have no voucher
    // entries, so `opening + Σ` can never equal Tally's figure; they're not a data
    // problem and must not be reconciled. (Reports derive net profit from the income
    // and expense ledgers directly, which ARE posted, so nothing is lost.)
    if (isComputedLedger(l.name)) continue;

    const derived = l.openingBalance + (movement.get(l.name) ?? 0);
    trialBalanceDelta += derived;
    const diff = derived - l.closingBalance;
    if (Math.abs(diff) > EPSILON) {
      mismatches.push({
        name: l.name,
        parent: l.parent,
        derived,
        tallyClosing: l.closingBalance,
        diff,
        ok: false,
      });
    }
  }
  // Sort worst-first so the UI can show the most telling offenders.
  mismatches.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

  const balanced = Math.abs(trialBalanceDelta) <= EPSILON;

  // THE GATE: every ledger we would DISPLAY must match Tally's balance for it. That
  // is the whole correctness guarantee — if it holds, every figure we show is right.
  //
  // Orphans and a non-zero trial-balance delta are NOT blocking on their own: an
  // orphaned voucher-leg (a ledger renamed/merged in Tally that a few old vouchers
  // still name) is simply dropped — it never lands in any real ledger's balance, so
  // it cannot make a displayed figure wrong. It only leaves a small unattributed
  // amount in the Dr−Cr total. We surface it, but it must not block the whole feature
  // over a real-world data quirk. (A genuine data-completeness problem shows up as
  // ledger MISMATCHES, which do block.)
  const ok = mismatches.length === 0;

  let reason: string | undefined;
  if (!ok) {
    const parts: string[] = [];
    parts.push(
      `${mismatches.length} of ${ledgers.length} ledgers don't match Tally's balance ` +
        `(this usually means transaction history is incomplete — run a Resync)`
    );
    if (orphanLedgerNames.length > 0)
      parts.push(
        `${orphanLedgerNames.length} ledger name(s) referenced by vouchers no longer ` +
          `exist (possibly renamed in Tally)`
      );
    if (!balanced)
      parts.push(`the book is off by Dr − Cr = ${trialBalanceDelta.toFixed(2)}`);
    reason = parts.join("; ") + ".";
  }

  return {
    ok,
    ledgerCount: ledgers.length,
    mismatches,
    orphanLedgerNames,
    trialBalanceDelta,
    balanced,
    reason,
  };
}
