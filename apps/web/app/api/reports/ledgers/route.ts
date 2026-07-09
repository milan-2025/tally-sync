import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { listLedgers } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search") ?? undefined;
  const active = await getActiveCompany(tenant.orgId);
  const result = active
    ? await listLedgers(tenant.orgId, active.companyGuid, { search })
    : { data: [], total: 0 };
  const ledgers = result.data;
  return NextResponse.json({ ledgers });
}
