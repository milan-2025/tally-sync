import { NextResponse } from "next/server";
import { z } from "zod";
import type { CompaniesReportResponse } from "@tally-sync/shared";
import { getDeviceTenant, getSessionTenant } from "@/lib/tenant";
import { reportCompanies, listCompanies } from "@/lib/repo/companies";
import {
  getDeviceResyncRequestedAt,
  getDeviceDiagnosticRequestedAt,
} from "@/lib/repo/devices";

export const runtime = "nodejs";

const reportSchema = z.object({
  companies: z.array(
    z.object({
      guid: z.string().min(1),
      name: z.string().min(1),
      startingFrom: z.string().optional(),
    })
  ),
});

/** Connector reports the Tally companies it can see; gets back the active one. */
export async function POST(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  }

  const { activeCompanyGuid } = await reportCompanies(
    tenant.orgId,
    tenant.deviceId,
    parsed.data.companies
  );
  const [resyncRequestedAt, diagnosticRequestedAt] = await Promise.all([
    getDeviceResyncRequestedAt(tenant.orgId, tenant.deviceId),
    getDeviceDiagnosticRequestedAt(tenant.orgId, tenant.deviceId),
  ]);
  const res: CompaniesReportResponse = {
    activeCompanyGuid,
    resyncRequestedAt,
    diagnosticRequestedAt,
  };
  return NextResponse.json(res);
}

/** Dashboard lists the org's known companies. */
export async function GET() {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const companies = await listCompanies(tenant.orgId);
  return NextResponse.json({ companies });
}
