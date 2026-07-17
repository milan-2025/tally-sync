import { reconcileBalances, getOpeningBasis } from "@/lib/repo/postings";
import type { DateRange } from "@/lib/date-range";
import type { ReconciliationDiagnostics } from "@tally-sync/shared";

/** Cap the detail we ship to the browser; reconcileBalances sorts worst-first. */
const MAX_SHOWN_MISMATCHES = 50;

/**
 * Resolves the global date filter into a *scope* for reports, and enforces the
 * correctness gate in ONE place.
 *
 * Why a scope rather than raw dates: a date range means different things to
 * different reports, and conflating them is an accounting error.
 *  - **Balance-sheet figures** (cash, bank, debtors, creditors) are cumulative and
 *    stated **as at** a date → `asOf`.
 *  - **P&L figures** (income, expense) are a **flow within** the period → `period`.
 *  - **Voucher listings** simply filter rows by date → `period`.
 *
 * The gate: Tally only publishes an "as of now" snapshot, so any dated figure must be
 * derived from postings — which is only trustworthy if our vouchers reconcile with
 * Tally. `resolveReportScope` runs that check once per page and returns `blocked` if
 * it fails, so pages render an explanation instead of a number we can't prove.
 * Unfiltered pages skip the check entirely and keep reading Tally's snapshot.
 */
export type ReportScope =
  | {
      status: "live";
      /** No filter: read Tally's snapshot, exactly as before. */
      asOf: undefined;
      period: undefined;
      filtered: false;
    }
  | {
      status: "dated";
      /** Balances as at this instant (range end, or now for an open-ended range). */
      asOf: Date;
      /** Flow within the range (P&L, voucher listings). */
      period: { start: Date; end: Date };
      filtered: true;
    }
  | ({ status: "blocked" } & ReconciliationDiagnostics);

export async function resolveReportScope(
  tenantId: string,
  companyGuid: string,
  range: DateRange
): Promise<ReportScope> {
  if (!range.filtered) {
    return { status: "live", asOf: undefined, period: undefined, filtered: false };
  }

  // We can't state a balance for a date earlier than the opening figures themselves:
  // Tally reports openings as at the start of whatever period was loaded when we last
  // read them, and everything before that is already inside those numbers. Say so
  // rather than derive something meaningless.
  const basis = await getOpeningBasis(tenantId, companyGuid);
  const asOfWanted = range.to ?? new Date();
  if (basis && asOfWanted < basis) {
    const d = basis.toISOString().slice(0, 10);
    return {
      status: "blocked",
      reason:
        `We only hold balances from ${d} onwards — Tally reports opening balances ` +
        `as at the start of the period it has open, and earlier activity is already ` +
        `folded into them. To go back further, open the wider period in TallyPrime ` +
        `(Alt+F2) and run a Resync.`,
      mismatches: [],
      orphanLedgerNames: [],
      ledgerCount: 0,
    };
  }

  const recon = await reconcileBalances(tenantId, companyGuid);
  if (!recon.ok) {
    return {
      status: "blocked",
      reason: recon.reason ?? "Postings do not reconcile with Tally.",
      mismatches: recon.mismatches.slice(0, MAX_SHOWN_MISMATCHES),
      orphanLedgerNames: recon.orphanLedgerNames.slice(0, MAX_SHOWN_MISMATCHES),
      ledgerCount: recon.ledgerCount,
    };
  }

  // Each bound defaults independently — see lib/date-range.
  const start = range.from ?? new Date(0);
  const end = range.to ?? new Date();
  return {
    status: "dated",
    asOf: end,
    period: { start, end },
    filtered: true,
  };
}
