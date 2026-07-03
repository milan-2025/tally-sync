import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { listDevices } from "@/lib/repo/devices";

export const runtime = "nodejs";

export async function GET() {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const devices = await listDevices(tenant.orgId);
  return NextResponse.json({ devices });
}
