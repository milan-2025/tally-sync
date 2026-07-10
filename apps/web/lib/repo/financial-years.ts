import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { FinancialYear, Voucher } from "@/lib/models";

/**
 * Financial years (Indian Apr–Mar) per book. Voucher numbering is scoped to a
 * year and a closed year rejects new postings. Years auto-provision on demand so
 * imported/legacy books keep working without manual setup.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface FyBounds {
  label: string;
  startDate: Date;
  endDate: Date;
}

/** The Indian financial year (Apr 1 – Mar 31) that contains `date`. */
export function fyBoundsFor(date: Date): FyBounds {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth(); // 0 = Jan
  // Jan–Mar belong to the FY that started the previous April.
  const startYear = m < 3 ? y - 1 : y;
  const startDate = new Date(Date.UTC(startYear, 3, 1, 0, 0, 0)); // Apr 1
  const endDate = new Date(Date.UTC(startYear + 1, 2, 31, 23, 59, 59, 999)); // Mar 31
  const label = `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
  return { label, startDate, endDate };
}

export interface FinancialYearView {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  status: "open" | "closed";
}

function toView(d: {
  _id: mongoose.Types.ObjectId;
  label: string;
  startDate: Date;
  endDate: Date;
  status: "open" | "closed";
}): FinancialYearView {
  return {
    id: d._id.toString(),
    label: d.label,
    startDate: d.startDate.toISOString().slice(0, 10),
    endDate: d.endDate.toISOString().slice(0, 10),
    status: d.status,
  };
}

/**
 * Find (or create, open) the financial year containing `date` for a book.
 * Auto-provisioning keeps legacy/imported books postable without setup.
 */
export async function resolveFinancialYear(
  tenantId: string,
  companyGuid: string,
  date: Date
): Promise<{ label: string; status: "open" | "closed" }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const bounds = fyBoundsFor(date);

  const fy = await FinancialYear.findOneAndUpdate(
    { orgId, companyGuid, label: bounds.label },
    {
      $setOnInsert: {
        orgId,
        companyGuid,
        label: bounds.label,
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        status: "open",
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return { label: fy!.label, status: fy!.status };
}

/** Ensure the year containing `now` exists for a freshly created book. */
export async function ensureCurrentFinancialYear(
  tenantId: string,
  companyGuid: string
): Promise<void> {
  await resolveFinancialYear(tenantId, companyGuid, new Date());
}

export async function listFinancialYears(
  tenantId: string,
  companyGuid: string
): Promise<FinancialYearView[]> {
  await connectToDatabase();
  const docs = await FinancialYear.find({ orgId: oid(tenantId), companyGuid })
    .sort({ startDate: -1 })
    .lean();
  return docs.map(toView);
}

/** Create the financial year immediately after the book's latest one. */
export async function createNextFinancialYear(
  tenantId: string,
  companyGuid: string
): Promise<{ ok: true; label: string } | { ok: false; error: string }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const latest = await FinancialYear.findOne({ orgId, companyGuid })
    .sort({ startDate: -1 })
    .lean();

  // Next year starts the day after the latest ends, else the current year.
  const seed = latest
    ? new Date(latest.endDate.getTime() + 24 * 60 * 60 * 1000)
    : new Date();
  const bounds = fyBoundsFor(seed);

  const exists = await FinancialYear.findOne({ orgId, companyGuid, label: bounds.label }).lean();
  if (exists) return { ok: false, error: `Financial year ${bounds.label} already exists.` };

  await FinancialYear.create({
    orgId,
    companyGuid,
    label: bounds.label,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    status: "open",
  });
  return { ok: true, label: bounds.label };
}

// ---------------------------------------------------------------------------
// Report periods — the financial years a user can VIEW reports for. Derived from
// the actual data span (min→max voucher date) so an 8-year-old imported book
// shows all 8 years without needing a FinancialYear row per year.
// ---------------------------------------------------------------------------

export interface ReportPeriod {
  label: string;
  start: Date;
  end: Date;
}

/** All financial years spanned by the book's data (newest first). */
export async function listReportPeriods(
  tenantId: string,
  companyGuid: string
): Promise<ReportPeriod[]> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const [min, max] = await Promise.all([
    Voucher.findOne({ orgId, companyGuid }).sort({ date: 1 }).select("date").lean(),
    Voucher.findOne({ orgId, companyGuid }).sort({ date: -1 }).select("date").lean(),
  ]);

  const first = min?.date ?? new Date();
  const last = max?.date ?? new Date();
  // Always include the current year so a fresh book still has a period.
  const endBound = last > new Date() ? last : new Date();

  const periods: ReportPeriod[] = [];
  let cursor = fyBoundsFor(first);
  const finalLabel = fyBoundsFor(endBound).label;
  // Walk forward year by year until we pass the final year.
  for (let guard = 0; guard < 100; guard++) {
    periods.push({ label: cursor.label, start: cursor.startDate, end: cursor.endDate });
    if (cursor.label === finalLabel) break;
    cursor = fyBoundsFor(new Date(cursor.endDate.getTime() + 24 * 60 * 60 * 1000));
  }
  return periods.reverse(); // newest first
}

/** Resolve the period to report on: the one matching `fyLabel`, else the latest. */
export async function resolveReportPeriod(
  tenantId: string,
  companyGuid: string,
  fyLabel?: string
): Promise<ReportPeriod> {
  const periods = await listReportPeriods(tenantId, companyGuid);
  if (fyLabel) {
    const match = periods.find((p) => p.label === fyLabel);
    if (match) return match;
  }
  return periods[0]; // newest
}

/**
 * One-query context for a report page: all selectable years + the chosen one.
 * `selected` is the period matching `fyLabel`, else the latest year.
 */
export async function getReportContext(
  tenantId: string,
  companyGuid: string,
  fyLabel?: string
): Promise<{ periods: ReportPeriod[]; selected: ReportPeriod }> {
  const periods = await listReportPeriods(tenantId, companyGuid);
  const selected =
    (fyLabel && periods.find((p) => p.label === fyLabel)) || periods[0];
  return { periods, selected };
}

/** Open or close a year (closing gates further posting into it). */
export async function setFinancialYearStatus(
  tenantId: string,
  companyGuid: string,
  label: string,
  status: "open" | "closed"
): Promise<boolean> {
  await connectToDatabase();
  const res = await FinancialYear.updateOne(
    { orgId: oid(tenantId), companyGuid, label },
    { $set: { status } }
  );
  return res.matchedCount > 0;
}
