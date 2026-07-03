import { NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { generatePairingCode } from "@/lib/repo/pairing";

export const runtime = "nodejs";

/** Dashboard user creates a one-time pairing code for their org. */
export async function POST() {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { code, expiresAt } = await generatePairingCode(tenant.orgId);
  return NextResponse.json({ code, expiresAt: expiresAt.toISOString() });
}
