import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { revokeDevice } from "@/lib/repo/devices";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({ deviceId: z.string().min(1) });

/** Revoke a device token — immediately stops that connector without touching others. */
export async function POST(req: Request) {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const ok = await revokeDevice(tenant.orgId, parsed.data.deviceId);
  if (!ok) {
    return NextResponse.json(
      { error: "Device not found or already revoked" },
      { status: 404 }
    );
  }
  await writeAudit(tenant, "connector.revoke", `Device ${parsed.data.deviceId}`);
  return NextResponse.json({ ok: true });
}
