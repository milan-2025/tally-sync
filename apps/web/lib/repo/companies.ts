import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { TallyCompany } from "@/lib/models";

/** Tenant-scoped company (book) registry + active-company selection. */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface CompanyView {
  companyGuid: string;
  companyName: string;
  isActive: boolean;
  updatedAt: string;
}

export async function listCompanies(tenantId: string): Promise<CompanyView[]> {
  await connectToDatabase();
  const docs = await TallyCompany.find({ orgId: oid(tenantId) })
    .sort({ companyName: 1 })
    .lean();
  return docs.map((d) => ({
    companyGuid: d.companyGuid,
    companyName: d.companyName,
    isActive: d.isActive,
    updatedAt: d.updatedAt.toISOString(),
  }));
}

/** Make exactly one company active for the org. */
export async function setActiveCompany(
  tenantId: string,
  companyGuid: string
): Promise<boolean> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const target = await TallyCompany.findOne({ orgId, companyGuid });
  if (!target) return false;

  await TallyCompany.updateMany({ orgId }, { $set: { isActive: false } });
  await TallyCompany.updateOne(
    { orgId, companyGuid },
    { $set: { isActive: true } }
  );
  return true;
}

/**
 * System-level: every active company across ALL orgs. Used only by the daily
 * report cron (which is authenticated by CRON_SECRET, not a user session) to
 * fan out per-org digests. Not for request-scoped use.
 */
export async function listActiveCompaniesAllOrgs(): Promise<
  { orgId: string; companyGuid: string; companyName: string }[]
> {
  await connectToDatabase();
  const docs = await TallyCompany.find({ isActive: true }).lean();
  return docs.map((d) => ({
    orgId: d.orgId.toString(),
    companyGuid: d.companyGuid,
    companyName: d.companyName,
  }));
}

export async function getActiveCompanyGuid(
  tenantId: string
): Promise<string | null> {
  await connectToDatabase();
  const active = await TallyCompany.findOne({
    orgId: oid(tenantId),
    isActive: true,
  }).lean();
  return active?.companyGuid ?? null;
}

/**
 * The company the dashboard is currently viewing: the org's active company, or
 * the first one if none is flagged active yet. `null` when no company synced.
 */
export async function getActiveCompany(
  tenantId: string
): Promise<{ companyGuid: string; companyName: string } | null> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const active =
    (await TallyCompany.findOne({ orgId, isActive: true }).lean()) ??
    (await TallyCompany.findOne({ orgId }).sort({ companyName: 1 }).lean());
  return active
    ? { companyGuid: active.companyGuid, companyName: active.companyName }
    : null;
}
