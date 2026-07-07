import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTenant } from "@/lib/tenant";
import { requestResync } from "@/lib/repo/devices";

export const runtime = "nodejs";

const schema = z.object({ deviceId: z.string().min(1) });

/**
 * Request a full resync for a connector. Sets a timestamp the connector reads on
 * its next cycle; it then zeroes its local AlterID watermarks and re-loads
 * everything. Safe — ingest upserts by GUID, so a full reload never duplicates.
 */
export async function POST(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const ok = await requestResync(tenant.orgId, parsed.data.deviceId);
  if (!ok) {
    return NextResponse.json(
      { error: "Device not found or revoked" },
      { status: 404 }
    );
  }
  return NextResponse.json({ ok: true });
}
