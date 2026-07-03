import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { listLedgers } from "@/lib/repo/reports";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search") ?? undefined;
  const ledgers = await listLedgers(tenant.orgId, { search });
  return NextResponse.json({ ledgers });
}
