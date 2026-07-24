import mongoose from "mongoose";
import type {
  MasterKind,
  VoucherKind,
  WriteLedgerPayload,
  WriteVoucherPayload,
} from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher, TallyCompany, WriteCommand } from "@/lib/models";
import { loadGroupClassifier } from "@/lib/repo/groups";
import {
  getEffectiveOpenings,
  isAccountingVoucherType,
  isPurchaseVoucherType,
  isSalesVoucherType,
  postingVoucherFlags,
  reconcileBalances,
} from "@/lib/repo/postings";

/**
 * "Back up app → Tally": replay everything we've synced for a company back INTO
 * Tally via the existing write-command queue. Masters (ledgers) are queued first,
 * then vouchers, so the connector — which drains the queue FIFO — always creates a
 * ledger before any voucher that references it.
 *
 * Fidelity notes:
 *  - Ledgers are seeded with their *effective* opening (re-based to the start of our
 *    voucher history) so replaying all vouchers reproduces Tally's closing balances
 *    without double-counting a financial-year-anchored opening.
 *  - Vouchers are replayed as their real Dr/Cr ledger lines, so ledger balances
 *    reconstruct correctly regardless of the voucher-type label. Tally assigns fresh
 *    voucher numbers; the originals aren't preserved.
 *  - Non-posting vouchers (orders, delivery/receipt notes, stock journals) and
 *    Optional/Cancelled vouchers are skipped — they don't affect ledger balances.
 *  - Bill-wise, GST/TDS breakups and cheque (bank) details are not re-attached; the
 *    net ledger movement is preserved, which is what the books need.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

/** Map a (possibly custom-named) Tally voucher type to a standard voucher kind. */
function toVoucherKind(voucherType: string): VoucherKind {
  const t = (voucherType || "").toLowerCase();
  if (/credit\s*note/.test(t)) return "Credit Note";
  if (/debit\s*note/.test(t)) return "Debit Note";
  if (isSalesVoucherType(voucherType)) return "Sales";
  if (isPurchaseVoucherType(voucherType)) return "Purchase";
  if (/contra/.test(t)) return "Contra";
  if (/receipt/.test(t)) return "Receipt";
  if (/payment/.test(t)) return "Payment";
  // Journal is the safe universal fallback: it accepts any set of Dr/Cr ledger
  // lines, so the postings (and thus balances) land even for exotic voucher types.
  return "Journal";
}

/** Group nature → the master kind + whether the ledger should be bill-wise. */
function ledgerMeta(nature: string): { masterKind: MasterKind; billwise: boolean } {
  switch (nature) {
    case "receivable":
      return { masterKind: "customer", billwise: true };
    case "payable":
      return { masterKind: "supplier", billwise: true };
    case "bank":
      return { masterKind: "bank", billwise: false };
    case "expense":
      return { masterKind: "expense", billwise: false };
    default:
      return { masterKind: "ledger", billwise: false };
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface RestoreResult {
  ledgers: number;
  vouchers: number;
  /** Vouchers left out (non-posting type, single-sided, or unbalanced). */
  skipped: number;
  /** Whether the synced book currently reconciles with Tally's own balances. */
  reconciled: boolean;
  /** When not reconciled, why — so the UI can warn the restore may be incomplete. */
  reconcileReason?: string;
}

export async function enqueueRestoreToTally(
  tenantId: string,
  userId: string,
  companyGuid: string
): Promise<{ ok: true; result: RestoreResult } | { ok: false; error: string }> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  const company = await TallyCompany.findOne({ orgId, companyGuid }).lean();
  if (!company) return { ok: false, error: "Unknown company" };

  // Don't stack a restore on top of unfinished writes: that risks duplicates and
  // vouchers landing before their ledgers. Make the user clear the queue first.
  const pending = await WriteCommand.countDocuments({
    orgId,
    companyGuid,
    status: "pending",
  });
  if (pending > 0) {
    return {
      ok: false,
      error:
        `There are ${pending} write(s) still pending for this company. ` +
        `Wait for the connector to finish them, then start the backup again.`,
    };
  }

  const [ledgers, classifier, openings, vDocs, recon] = await Promise.all([
    Ledger.find({ orgId, companyGuid }).select("name parent pan").lean(),
    loadGroupClassifier(tenantId, companyGuid),
    getEffectiveOpenings(tenantId, companyGuid),
    Voucher.find({ orgId, companyGuid, ...postingVoucherFlags() })
      .select("date voucherType narration entries")
      .sort({ date: 1, _id: 1 })
      .lean(),
    reconcileBalances(tenantId, companyGuid),
  ]);

  if (ledgers.length === 0 && vDocs.length === 0) {
    return { ok: false, error: "No synced data to back up for this company yet." };
  }

  // --- Masters (queued first) ---
  const ledgerPayloads: WriteLedgerPayload[] = ledgers.map((l) => {
    const nature = classifier.natureOf(l.parent);
    const { masterKind, billwise } = ledgerMeta(nature);
    const opening = openings.get(l.name) ?? 0;
    return {
      masterKind,
      name: l.name,
      parent: l.parent || "Primary",
      billwise,
      openingBalance: Math.abs(opening) < 0.005 ? undefined : round2(opening),
      pan: l.pan || undefined,
    };
  });

  // --- Vouchers ---
  let skipped = 0;
  const voucherPayloads: WriteVoucherPayload[] = [];
  for (const v of vDocs) {
    if (!isAccountingVoucherType(v.voucherType)) {
      skipped++;
      continue;
    }
    const lines = (v.entries || [])
      .filter((e) => e.ledgerName && Math.abs(e.amount) >= 0.005)
      .map((e) => ({
        ledgerName: e.ledgerName,
        drCr: (e.amount >= 0 ? "dr" : "cr") as "dr" | "cr",
        amount: round2(Math.abs(e.amount)),
      }));
    // Need at least two sides, and it must balance or Tally rejects it.
    if (lines.length < 2) {
      skipped++;
      continue;
    }
    const net = lines.reduce((s, l) => s + (l.drCr === "dr" ? l.amount : -l.amount), 0);
    if (Math.abs(net) > 0.01) {
      skipped++;
      continue;
    }
    voucherPayloads.push({
      voucherKind: toVoucherKind(v.voucherType),
      date: new Date(v.date).toISOString().slice(0, 10),
      narration: v.narration || "",
      lines,
    });
  }

  // Insert as one batch. Incrementing createdAt guarantees every ledger sorts
  // before every voucher, so the FIFO connector applies masters first — even across
  // multiple drain cycles (the queue is served oldest-first).
  const base = Date.now();
  let seq = 0;
  const mk = (kind: string, payload: unknown) => ({
    orgId,
    companyGuid,
    companyName: company.companyName,
    commandId: crypto.randomUUID(),
    kind,
    payload,
    status: "pending" as const,
    createdBy: oid(userId),
    createdAt: new Date(base + seq++),
  });

  const docs = [
    ...ledgerPayloads.map((p) => mk("ledger.create", p)),
    ...voucherPayloads.map((p) => mk("voucher.create", p)),
  ];
  if (docs.length === 0) {
    return { ok: false, error: "Nothing to back up after filtering." };
  }
  await WriteCommand.insertMany(docs, { ordered: true });

  return {
    ok: true,
    result: {
      ledgers: ledgerPayloads.length,
      vouchers: voucherPayloads.length,
      skipped,
      reconciled: recon.ok,
      reconcileReason: recon.ok ? undefined : recon.reason,
    },
  };
}
