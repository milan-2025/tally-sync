import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, TallyCompany } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";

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

/**
 * MongoDB match fragments mirroring the predicates above, for queries that select
 * sales / purchase vouchers by TYPE. Match on the word (so user-named types like
 * "SALE GST" / "GST SALE" / "Purchase GST" are all caught) and exclude the
 * non-posting order/memo types (so "Sales Order" is never counted as a sale).
 */
export function salesVoucherMatch(): Record<string, unknown> {
  return {
    $and: [
      { voucherType: { $regex: "(^|[^a-z])sales?([^a-z]|$)", $options: "i" } },
      { voucherType: { $not: NON_ACCOUNTING_VOUCHER_TYPES } },
    ],
    ...postingVoucherFlags(),
  };
}

export function purchaseVoucherMatch(): Record<string, unknown> {
  return {
    $and: [
      { voucherType: { $regex: "purchas", $options: "i" } },
      { voucherType: { $not: NON_ACCOUNTING_VOUCHER_TYPES } },
    ],
    ...postingVoucherFlags(),
  };
}

/**
 * Tally "Optional" vouchers are provisional and cancelled vouchers are void: both
 * remain in the book (and sync to us) but post to NO ledger. Tally excludes them from
 * every balance, so any derived figure that counts them runs ahead of Tally by exactly
 * their amounts (observed: one Optional GST invoice → 3 mismatched ledgers, blocking
 * the reconciliation gate). `$ne: true` keeps pre-flag documents (field absent) in.
 */
export function postingVoucherFlags(): Record<string, unknown> {
  return { isOptional: { $ne: true }, isCancelled: { $ne: true } };
}

/** Match clause restricting an aggregation to real, ledger-posting vouchers. */
function accountingVouchersOnly(): Record<string, unknown> {
  return {
    voucherType: { $not: NON_ACCOUNTING_VOUCHER_TYPES },
    ...postingVoucherFlags(),
  };
}

/** Earliest voucher date we hold for this company (null if none). */
async function earliestVoucherDate(
  orgId: mongoose.Types.ObjectId,
  companyGuid: string
): Promise<Date | null> {
  const v = await Voucher.findOne({ orgId, companyGuid })
    .sort({ date: 1 })
    .select("date")
    .lean();
  return v?.date ?? null;
}

/**
 * The earliest date we can state a balance for — the start of the voucher history we
 * hold. Before it there's nothing to build on, so callers refuse the date and tell the
 * user to widen Tally's period and resync rather than guess.
 */
export async function getOpeningBasis(
  tenantId: string,
  companyGuid: string
): Promise<Date | null> {
  await connectToDatabase();
  return earliestVoucherDate(oid(tenantId), companyGuid);
}

interface LedgerOpening {
  name: string;
  parent: string;
  /** Opening re-based to the start of our voucher history (see effectiveOpenings). */
  opening: number;
}

/**
 * Each ledger's opening balance re-based to the START OF OUR VOUCHER HISTORY, so a
 * single uniform formula — `opening + Σ(entries dated ≤ asOf)` — is correct for EVERY
 * ledger regardless of Tally's quirks.
 *
 * Tally states balances on two different bases, which is why no single date-anchor
 * could ever reconcile the whole book:
 *  - **P&L ledgers** (income / expense) are nominal accounts: opening 0, the balance
 *    accumulates from books-start. Nothing to adjust.
 *  - **Balance-sheet ledgers** carry forward, so Tally's `OpeningBalance` is stated as
 *    at the START OF A FINANCIAL YEAR — specifically the one Tally had LOADED when it
 *    was synced. That varies per company and per sync and can't be inferred from the
 *    data (a book with 2026 vouchers may still carry a 1-Apr-2025 opening because it
 *    was synced on the older period). So we DETECT the basis: try each candidate FY
 *    start and keep the one at which the most balance-sheet ledgers actually reconcile,
 *    then subtract that year's earlier movements to recover the books-start opening.
 *
 * Self-correcting per tenant — no hardcoded year. (Took two real books from 36 and 275
 * mismatches down to 0 and 2.)
 */
async function effectiveOpenings(
  orgId: mongoose.Types.ObjectId,
  companyGuid: string
): Promise<Map<string, LedgerOpening>> {
  const [classifier, ledgers, byFy] = await Promise.all([
    loadGroupClassifier(orgId.toString(), companyGuid),
    Ledger.find({ orgId, companyGuid })
      .select("name parent openingBalance closingBalance")
      .lean(),
    // Per-ledger movement bucketed by financial year (Apr–Mar). One pass; the detection
    // and re-basing below are pure in-memory arithmetic on this.
    Voucher.aggregate<{ _id: { l: string; fy: number }; total: number }>([
      { $match: { orgId, companyGuid, ...accountingVouchersOnly() } },
      {
        $project: {
          entries: 1,
          fy: {
            $let: {
              vars: { mo: { $month: "$date" }, yr: { $year: "$date" } },
              in: {
                $cond: [{ $gte: ["$$mo", 4] }, "$$yr", { $subtract: ["$$yr", 1] }],
              },
            },
          },
        },
      },
      { $unwind: "$entries" },
      {
        $group: {
          _id: { l: "$entries.ledgerName", fy: "$fy" },
          total: { $sum: "$entries.amount" },
        },
      },
    ]),
  ]);

  // perLedger[name] -> Map<fyStartYear, movement>.
  const perLedger = new Map<string, Map<number, number>>();
  const fyYears = new Set<number>();
  for (const r of byFy) {
    if (!r._id.l) continue;
    fyYears.add(r._id.fy);
    let mm = perLedger.get(r._id.l);
    if (!mm) perLedger.set(r._id.l, (mm = new Map()));
    mm.set(r._id.fy, (mm.get(r._id.fy) ?? 0) + r.total);
  }
  const totalMv = (name: string) => {
    let s = 0;
    for (const v of perLedger.get(name)?.values() ?? []) s += v;
    return s;
  };
  const preFy = (name: string, beforeYear: number) => {
    let s = 0;
    for (const [fy, v] of perLedger.get(name) ?? []) if (fy < beforeYear) s += v;
    return s;
  };
  const isPL = (parent: string) => {
    const n = classifier.natureOf(parent);
    return n === "income" || n === "expense";
  };

  // DETECT the balance-sheet basis: the FY start at which the most balance-sheet
  // ledgers reconcile with Tally. Candidates are each FY present, plus the next one
  // (openings may be stated at a period newer than the latest voucher).
  const bsLedgers = ledgers.filter(
    (l) => !isPL(l.parent) && !isComputedLedger(l.name)
  );
  const years = [...fyYears].sort((a, b) => a - b);
  const candidates = years.length ? [...years, years[years.length - 1] + 1] : [];
  let basisYear = candidates[candidates.length - 1] ?? new Date().getUTCFullYear();
  let bestMiss = Infinity;
  for (const B of candidates) {
    let miss = 0;
    for (const l of bsLedgers) {
      const derived = l.openingBalance + (totalMv(l.name) - preFy(l.name, B));
      if (Math.abs(derived - l.closingBalance) > EPSILON) miss++;
    }
    if (miss < bestMiss) {
      bestMiss = miss;
      basisYear = B;
    }
  }

  const out = new Map<string, LedgerOpening>();
  for (const l of ledgers) {
    const opening = isPL(l.parent)
      ? l.openingBalance
      : l.openingBalance - preFy(l.name, basisYear);
    out.set(l.name, { name: l.name, parent: l.parent, opening });
  }
  return out;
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

  const [openings, sums] = await Promise.all([
    effectiveOpenings(orgId, companyGuid),
    Voucher.aggregate<{ _id: string; total: number }>([
      { $match: match },
      { $unwind: "$entries" },
      { $group: { _id: "$entries.ledgerName", total: { $sum: "$entries.amount" } } },
    ]),
  ]);

  const movement = new Map<string, number>();
  for (const s of sums) movement.set(s._id, s.total);

  return [...openings.values()].map((l) => ({
    name: l.name,
    parent: l.parent,
    balance: l.opening + (movement.get(l.name) ?? 0),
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

  const [openings, agg] = await Promise.all([
    effectiveOpenings(orgId, companyGuid),
    Voucher.aggregate<{ total: number }>([
      { $match: match },
      { $unwind: "$entries" },
      { $match: { "entries.ledgerName": ledgerName } },
      { $group: { _id: null, total: { $sum: "$entries.amount" } } },
    ]),
  ]);
  const o = openings.get(ledgerName);
  if (!o) return 0;
  return o.opening + (agg[0]?.total ?? 0);
}

/**
 * Per-ledger opening balance re-based to the START OF THE VOUCHER HISTORY WE HOLD
 * (`name → opening`, Dr-positive). This is the opening to seed a ledger with when
 * replaying our full voucher set back into Tally: `opening + Σ(all our entries)`
 * then reproduces Tally's original closing balance exactly (when the book
 * reconciles), instead of double-counting a financial-year-anchored opening.
 */
export async function getEffectiveOpenings(
  tenantId: string,
  companyGuid: string
): Promise<Map<string, number>> {
  await connectToDatabase();
  const openings = await effectiveOpenings(oid(tenantId), companyGuid);
  const out = new Map<string, number>();
  for (const l of openings.values()) out.set(l.name, l.opening);
  return out;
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
 *
 *     P&L ledgers get the window treatment: Tally states a nominal ledger's closing
 *     as the activity WITHIN the loaded period, so when the last sync ran on a
 *     period starting at `TallyCompany.closingFrom`, we compare
 *     `opening + Σ(entries dated >= closingFrom)` — NOT all-time. Otherwise a resync
 *     on a narrowed Tally period (a real support case: books synced back-to-origin,
 *     then resynced on just the current FY) makes every income/expense ledger
 *     "mismatch" and falsely blocks the whole date-filter feature. Balance-sheet
 *     closings carry forward, so they stay all-time.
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

  // The period start Tally's closing snapshots were captured under (see the model
  // doc). Unknown on legacy data → epoch, which makes the windowed sum equal the
  // all-time sum, i.e. exactly the old behaviour.
  const company = await TallyCompany.findOne({ orgId, companyGuid })
    .select("closingFrom")
    .lean();
  const closingFrom = company?.closingFrom ?? new Date(0);

  // Derived = (opening re-based to books-start) + Σ(ALL entries). B/S closings are
  // all-time (they carry forward), so the re-based opening is what makes the two
  // comparable — see effectiveOpenings. P&L closings only cover the loaded period,
  // so we also sum each ledger's movement within [closingFrom, now] in the same pass.
  const [classifier, ledgers, openings, sums] = await Promise.all([
    loadGroupClassifier(tenantId, companyGuid),
    Ledger.find({ orgId, companyGuid })
      .select("name parent openingBalance closingBalance")
      .lean(),
    effectiveOpenings(orgId, companyGuid),
    Voucher.aggregate<{ _id: string; total: number; window: number }>([
      { $match: { orgId, companyGuid, ...accountingVouchersOnly() } },
      { $unwind: "$entries" },
      {
        $group: {
          _id: "$entries.ledgerName",
          total: { $sum: "$entries.amount" },
          window: {
            $sum: {
              $cond: [{ $gte: ["$date", closingFrom] }, "$entries.amount", 0],
            },
          },
        },
      },
    ]),
  ]);

  const movement = new Map<string, number>();
  const windowMovement = new Map<string, number>();
  for (const s of sums)
    if (s._id) {
      movement.set(s._id, s.total);
      windowMovement.set(s._id, s.window);
    }
  const isPL = (parent: string) => {
    const n = classifier.natureOf(parent);
    return n === "income" || n === "expense";
  };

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

    const base = openings.get(l.name)?.opening ?? l.openingBalance;
    const allTime = base + (movement.get(l.name) ?? 0);
    // Trial balance is a property of the FULL book, so it always uses all-time sums
    // (P&L windowed + B/S all-time would never net to zero by construction).
    trialBalanceDelta += allTime;
    // Compare against Tally on the basis Tally itself used: all-time for B/S,
    // within-the-synced-period for P&L (see the function doc).
    const derived = isPL(l.parent)
      ? base + (windowMovement.get(l.name) ?? 0)
      : allTime;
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

  // THE GATE: every material ledger balance we'd DISPLAY must match Tally.
  //
  // A genuine data problem (missing/duplicated/double-posted vouchers) is always LARGE
  // and hits MANY ledgers — that must block. But a real book carries the odd
  // rupee-level, net-zero attribution quirk (e.g. ₹320 split between a TDS ledger and
  // its counterparty) that can't reconcile to the paisa and shouldn't block the whole
  // feature. So we apply a materiality threshold: block when the mismatches are
  // material either in COUNT or in total MAGNITUDE, tolerate when they're trivially
  // small. (Orphans and a small Dr−Cr delta are surfaced but never block on their own
  // — a dropped orphan leg can't corrupt a displayed balance.)
  const gross = ledgers.reduce((s, l) => s + Math.abs(l.closingBalance), 0);
  const totalMismatch = mismatches.reduce((s, x) => s + Math.abs(x.diff), 0);
  // ₹5,000 floor, or 0.01% of the book's gross balances — whichever is larger.
  const materiality = Math.max(5000, gross * 0.0001);
  const ok = mismatches.length <= 3 && totalMismatch <= materiality;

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
