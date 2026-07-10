import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { listCompanies } from "@/lib/repo/companies";

export const runtime = "nodejs";

/** Dashboard lists the org's known companies. */
export async function GET() {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const companies = await listCompanies(tenant.orgId);
  return NextResponse.json({ companies });
}
