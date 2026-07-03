import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { listOutstandings } from "@/lib/repo/reports";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const kind = searchParams.get("kind") === "payable" ? "payable" : "receivable";
  const outstandings = await listOutstandings(tenant.orgId, kind);
  return NextResponse.json({ outstandings });
}
