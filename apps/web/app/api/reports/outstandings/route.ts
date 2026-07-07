import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { listOutstandings } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const kind = searchParams.get("kind") === "payable" ? "payable" : "receivable";
  const active = await getActiveCompany(tenant.orgId);
  const outstandings = active
    ? await listOutstandings(tenant.orgId, active.companyGuid, kind)
    : [];
  return NextResponse.json({ outstandings });
}
