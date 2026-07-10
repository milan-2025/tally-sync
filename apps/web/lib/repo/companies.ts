import mongoose from "mongoose";
import type { CompanyDTO } from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { TallyCompany } from "@/lib/models";

/** Tenant-scoped Tally-company registry + active-company selection. */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface CompanyView {
  companyGuid: string;
  companyName: string;
  isActive: boolean;
  updatedAt: string;
}

/**
 * Record the companies a connector reports. New companies are inserted; the
 * `isActive` flag on existing docs is left untouched (it's user-controlled). If
 * the org has no active company afterwards, the first reported one is activated
 * so sync works out of the box.
 */
export async function reportCompanies(
  tenantId: string,
  deviceId: string | null,
  companies: CompanyDTO[]
): Promise<{ activeCompanyGuid: string | null }> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  const now = new Date();

  if (companies.length > 0) {
    await TallyCompany.bulkWrite(
      companies.map((c) => ({
        updateOne: {
          filter: { orgId, companyGuid: c.guid },
          update: {
            $set: {
              companyName: c.name,
              updatedAt: now,
              ...(deviceId ? { deviceId: oid(deviceId) } : {}),
            },
            $setOnInsert: { orgId, companyGuid: c.guid, isActive: false },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }

  let active = await TallyCompany.findOne({ orgId, isActive: true }).lean();
  if (!active && companies.length > 0) {
    await TallyCompany.updateOne(
      { orgId, companyGuid: companies[0].guid },
      { $set: { isActive: true } }
    );
    active = await TallyCompany.findOne({
      orgId,
      companyGuid: companies[0].guid,
    }).lean();
  }

  return { activeCompanyGuid: active?.companyGuid ?? null };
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
