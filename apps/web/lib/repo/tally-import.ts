import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { TallyGroup, Ledger, Voucher } from "@/lib/models";
import { fyBoundsFor, resolveFinancialYear } from "@/lib/repo/financial-years";
import type { ParsedTallyExport } from "@/lib/tally-import/parse";

/**
 * Commit a parsed Tally export into a book (STANDALONE onboarding, Phase 4).
 * Groups/ledgers upsert by name; vouchers by GUID. No connector involved.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface ImportOptions {
  /** true = import transaction history (opening = Tally opening; vouchers rebuild
   * balances). false = cutover snapshot (opening = Tally CLOSING; no vouchers). */
  withHistory: boolean;
}

export interface ImportResult {
  groups: number;
  ledgers: number;
  vouchers: number;
}

/** Preview-time sanity checks so non-technical users see problems before committing. */
export function importWarnings(parsed: ParsedTallyExport): string[] {
  const warnings: string[] = [];
  const unbalanced = parsed.vouchers.filter(
    (v) => v.entries.length > 0 && Math.round(v.entries.reduce((s, e) => s + e.amount, 0) * 100) !== 0
  ).length;
  if (unbalanced > 0) {
    warnings.push(`${unbalanced} voucher(s) don't balance and may distort figures.`);
  }
  if (parsed.ledgers.length === 0) {
    warnings.push("No ledgers found — did you export Masters (All Masters) as XML?");
  }
  return warnings;
}

export async function importTallyData(
  tenantId: string,
  companyGuid: string,
  parsed: ParsedTallyExport,
  opts: ImportOptions
): Promise<ImportResult> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const now = new Date();

  // --- Groups (upsert by name) ---
  if (parsed.groups.length > 0) {
    await TallyGroup.bulkWrite(
      parsed.groups.map((g) => ({
        updateOne: {
          filter: { orgId, companyGuid, name: g.name },
          update: {
            $set: {
              parent: g.parent,
              isRevenue: g.isRevenue,
              isDeemedPositive: g.isDeemedPositive,
              alterId: g.alterId,
              updatedAt: now,
            },
            $setOnInsert: {
              orgId,
              companyGuid,
              name: g.name,
              tallyGuid: g.tallyGuid || `tly:grp:${g.name}`,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }

  // --- Ledgers (upsert by name) ---
  if (parsed.ledgers.length > 0) {
    await Ledger.bulkWrite(
      parsed.ledgers.map((l) => {
        const opening = opts.withHistory ? l.openingBalance : l.closingBalance;
        return {
          updateOne: {
            filter: { orgId, companyGuid, name: l.name },
            update: {
              $set: {
                parent: l.parent,
                openingBalance: opening,
                closingBalance: opening,
                alterId: l.alterId,
                ...(l.gstin ? { gstin: l.gstin } : {}),
                ...(l.state ? { state: l.state } : {}),
                ...(l.pan ? { pan: l.pan } : {}),
                updatedAt: now,
              },
              $setOnInsert: {
                orgId,
                companyGuid,
                name: l.name,
                tallyGuid: l.tallyGuid || `tly:led:${l.name}`,
              },
            },
            upsert: true,
          },
        };
      }),
      { ordered: false }
    );
  }

  // --- Vouchers (only for full-history imports) ---
  let voucherCount = 0;
  if (opts.withHistory && parsed.vouchers.length > 0) {
    await Voucher.bulkWrite(
      parsed.vouchers.map((v) => ({
        updateOne: {
          filter: { orgId, companyGuid, tallyGuid: v.tallyGuid },
          update: {
            $set: {
              date: new Date(v.date),
              voucherType: v.voucherType,
              voucherNumber: v.voucherNumber,
              partyName: v.partyName,
              amount: v.amount,
              narration: v.narration,
              alterId: v.alterId,
              entries: v.entries,
              ...(v.taxBreakups && v.taxBreakups.length ? { taxBreakups: v.taxBreakups } : {}),
              ...(v.tdsBreakups && v.tdsBreakups.length ? { tdsBreakups: v.tdsBreakups } : {}),
              updatedAt: now,
            },
            $setOnInsert: { orgId, companyGuid, tallyGuid: v.tallyGuid },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    );
    voucherCount = parsed.vouchers.length;

    // Ensure a financial year exists for each year the imported vouchers touch.
    const byLabel = new Map<string, Date>();
    for (const v of parsed.vouchers) {
      const dt = new Date(v.date);
      if (!Number.isNaN(dt.getTime())) byLabel.set(fyBoundsFor(dt).label, dt);
    }
    for (const dt of byLabel.values()) {
      await resolveFinancialYear(tenantId, companyGuid, dt);
    }
  }

  return { groups: parsed.groups.length, ledgers: parsed.ledgers.length, vouchers: voucherCount };
}
