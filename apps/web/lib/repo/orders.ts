import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Voucher } from "@/lib/models";
import { salesVoucherMatch } from "@/lib/repo/postings";

/**
 * Sales-order billing status — READ-ONLY VIEW derived from synced vouchers.
 *
 * "Has the accountant made the bill for this sales order yet?" is answered by
 * linking each Sales Order voucher to the sales invoices that fulfil it:
 *
 *  1. **Reference pass (exact).** When a bill is made AGAINST the order in Tally,
 *     its batch allocations carry the order number; the connector ships those as
 *     `orderRefs`. A bill whose refs contain the order's voucherNumber is a hard
 *     link — allocated greedily (oldest order first) when one bill covers several
 *     orders, so nothing is double-counted.
 *  2. **Heuristic pass (fallback).** Bills made WITHOUT selecting the order (no
 *     refs) are matched by same party + dated on/after the order + amount equal to
 *     the order's remaining amount (±0.5% or ₹1). Each bill fulfils at most one
 *     order. Deliberately conservative: a miss shows "Not billed" (a prompt to
 *     check), never a false "Billed".
 *
 * An order is **billed** when linked bills cover its full amount, **partial** when
 * some but not all, **unbilled** otherwise. Cancelled orders are skipped.
 *
 * Nothing here writes anywhere — it's pure reporting over our own database.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

/** Tolerance for "fully billed": ₹1 or 0.5% of the order, whichever is larger. */
function fullTolerance(orderAmount: number): number {
  return Math.max(1, orderAmount * 0.005);
}

const normRef = (s: string) =>
  s
    // Tally's empty-reference placeholder arrives as "&#4; Not Applicable" —
    // strip entity/control junk so it normalizes to a recognizable string.
    .replace(/&#\d+;/g, " ")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** "No reference" placeholders must never count as an order link. */
const isJunkRef = (s: string) => !s || /^not\s*applicable$/.test(s);

/** A bill's usable order references (normalized, junk dropped). */
const usableRefs = (bill: { orderRefs?: string[] }): string[] =>
  (bill.orderRefs ?? []).map(normRef).filter((r) => !isJunkRef(r));

export interface LinkedBill {
  voucherNumber: string;
  date: string; // ISO
  amount: number; // portion allocated to this order
  matchedBy: "reference" | "heuristic";
}

export interface SalesOrderView {
  tallyGuid: string;
  date: string; // ISO
  voucherNumber: string;
  partyName: string;
  amount: number;
  billedAmount: number;
  pendingAmount: number;
  status: "billed" | "partial" | "unbilled";
  bills: LinkedBill[];
}

export interface PartyOrderSummary {
  partyName: string;
  orderCount: number;
  unbilledCount: number; // unbilled + partial
  pendingAmount: number;
  /** false ⇒ this party has orders awaiting a bill ("bill not created" flag). */
  allBilled: boolean;
}

export interface SalesOrderReport {
  orders: SalesOrderView[];
  parties: PartyOrderSummary[];
  totals: {
    orders: number;
    billed: number;
    partial: number;
    unbilled: number;
    pendingAmount: number;
  };
}

interface BillDoc {
  date: Date;
  voucherNumber: string;
  partyName: string;
  amount: number;
  orderRefs?: string[];
}

export async function salesOrderReport(
  tenantId: string,
  companyGuid: string,
  period?: { start: Date; end: Date }
): Promise<SalesOrderReport> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const orderFilter: Record<string, unknown> = {
    orgId,
    companyGuid,
    voucherType: { $regex: "sales\\s*order", $options: "i" },
    isCancelled: { $ne: true },
  };
  // The date filter scopes which ORDERS are shown; bills are matched from the whole
  // book regardless, because billing often happens after the filtered window.
  if (period) orderFilter.date = { $gte: period.start, $lte: period.end };

  // Bills = posting sales voucher types ("Sales", "SALE GST", …). salesVoucherMatch
  // already drops the stock non-posting names, but its exclusion list is exact-match —
  // a CUSTOM-named order type like "Sales Order GST" contains the word "Sales" and
  // would slip through, letting an order match itself as its own bill. Anything with
  // "order" in the type is a commitment, never a bill, so exclude the word outright.
  const billFilter: Record<string, unknown> = {
    orgId,
    companyGuid,
    ...salesVoucherMatch(),
    $nor: [{ voucherType: { $regex: "order", $options: "i" } }],
  };

  const [orderDocs, billDocs] = await Promise.all([
    Voucher.find(orderFilter)
      .select("tallyGuid date voucherNumber partyName amount")
      .sort({ date: -1 })
      .limit(2000)
      .lean(),
    Voucher.find(billFilter)
      .select("date voucherNumber partyName amount orderRefs")
      .sort({ date: 1 })
      .lean<BillDoc[]>(),
  ]);

  interface Working {
    view: SalesOrderView;
    normNumber: string;
    normParty: string;
  }
  const working: Working[] = orderDocs.map((o) => ({
    view: {
      tallyGuid: o.tallyGuid,
      date: o.date.toISOString(),
      voucherNumber: o.voucherNumber,
      partyName: o.partyName,
      amount: Math.abs(o.amount),
      billedAmount: 0,
      pendingAmount: Math.abs(o.amount),
      status: "unbilled",
      bills: [],
    },
    normNumber: normRef(o.voucherNumber),
    normParty: normRef(o.partyName),
  }));

  // Orders indexed by number for the reference pass. Same number on several orders
  // (different order books) is disambiguated by party below.
  const byNumber = new Map<string, Working[]>();
  for (const w of working) {
    if (!w.normNumber) continue;
    const arr = byNumber.get(w.normNumber);
    if (arr) arr.push(w);
    else byNumber.set(w.normNumber, [w]);
  }

  const usedBills = new Set<BillDoc>();

  // --- Pass 1: hard links via order references ---
  for (const bill of billDocs) {
    const refs = usableRefs(bill);
    if (refs.length === 0) continue;

    // Orders this bill references — SAME PARTY only. A genuine order reference
    // always belongs to the bill's own party; without this, an unrelated Reference
    // (customer PO no., e-way bill…) that happens to equal another party's order
    // number would create a false link.
    const matched: Working[] = [];
    for (const r of refs) {
      const candidates = (byNumber.get(r) ?? []).filter(
        (w) => w.normParty === normRef(bill.partyName)
      );
      matched.push(...candidates);
    }
    if (matched.length === 0) continue;
    usedBills.add(bill);

    // Allocate the bill amount across its orders, oldest first, up to each
    // order's remaining amount — one rupee is never counted twice.
    matched.sort((a, b) => a.view.date.localeCompare(b.view.date));
    let remaining = Math.abs(bill.amount);
    for (const w of matched) {
      const room = w.view.amount - w.view.billedAmount;
      const take = Math.min(remaining, Math.max(0, room));
      w.view.billedAmount += take;
      w.view.bills.push({
        voucherNumber: bill.voucherNumber,
        date: bill.date.toISOString(),
        amount: take,
        matchedBy: "reference",
      });
      remaining -= take;
      if (remaining <= 0) break;
    }
  }

  // --- Pass 2: heuristic for orders the reference pass didn't cover ---
  // Bills without USABLE refs (and not used above), grouped by party. Junk-only
  // refs (Tally's "&#4; Not Applicable" empty-reference placeholder) count as no
  // refs — treating them as real ones once excluded every bill in a whole book
  // from this pass and flagged every order "Not billed".
  const spareByParty = new Map<string, BillDoc[]>();
  for (const bill of billDocs) {
    if (usedBills.has(bill)) continue;
    if (usableRefs(bill).length > 0) continue; // real refs that just didn't match us
    const key = normRef(bill.partyName);
    const arr = spareByParty.get(key);
    if (arr) arr.push(bill);
    else spareByParty.set(key, [bill]);
  }

  // Oldest orders claim bills first (natural fulfilment order).
  const pending = working
    .filter((w) => w.view.amount - w.view.billedAmount > fullTolerance(w.view.amount))
    .sort((a, b) => a.view.date.localeCompare(b.view.date));
  for (const w of pending) {
    const candidates = spareByParty.get(w.normParty) ?? [];
    const need = w.view.amount - w.view.billedAmount;
    const idx = candidates.findIndex(
      (b) =>
        b.date.toISOString() >= w.view.date &&
        Math.abs(Math.abs(b.amount) - need) <= fullTolerance(w.view.amount)
    );
    if (idx === -1) continue;
    const bill = candidates[idx];
    candidates.splice(idx, 1); // each bill fulfils at most one order
    w.view.billedAmount += Math.abs(bill.amount);
    w.view.bills.push({
      voucherNumber: bill.voucherNumber,
      date: bill.date.toISOString(),
      amount: Math.abs(bill.amount),
      matchedBy: "heuristic",
    });
  }

  // --- Finalize statuses + party rollup ---
  let billed = 0;
  let partial = 0;
  let unbilled = 0;
  let pendingAmount = 0;
  const parties = new Map<string, PartyOrderSummary>();
  for (const w of working) {
    const v = w.view;
    v.pendingAmount = Math.max(0, v.amount - v.billedAmount);
    v.status =
      v.pendingAmount <= fullTolerance(v.amount)
        ? "billed"
        : v.billedAmount > 0
          ? "partial"
          : "unbilled";
    if (v.status === "billed") billed++;
    else if (v.status === "partial") partial++;
    else unbilled++;
    if (v.status !== "billed") pendingAmount += v.pendingAmount;

    const key = v.partyName || "(no party)";
    let p = parties.get(key);
    if (!p) {
      p = {
        partyName: key,
        orderCount: 0,
        unbilledCount: 0,
        pendingAmount: 0,
        allBilled: true,
      };
      parties.set(key, p);
    }
    p.orderCount++;
    if (v.status !== "billed") {
      p.unbilledCount++;
      p.pendingAmount += v.pendingAmount;
      p.allBilled = false;
    }
  }

  const partyList = [...parties.values()].sort(
    (a, b) => b.pendingAmount - a.pendingAmount
  );

  return {
    orders: working.map((w) => w.view),
    parties: partyList,
    totals: {
      orders: working.length,
      billed,
      partial,
      unbilled,
      pendingAmount,
    },
  };
}
