import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { requestResync } from "@/lib/repo/devices";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({ deviceId: z.string().min(1) });

/**
 * Request a full resync for a connector. Sets a timestamp the connector reads on
 * its next cycle; it then zeroes its local AlterID watermarks and re-loads
 * everything. Safe — ingest upserts by GUID, so a full reload never duplicates.
 */
export async function POST(req: Request) {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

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
  await writeAudit(tenant, "connector.resync", `Device ${parsed.data.deviceId}`);
  return NextResponse.json({ ok: true });
}
