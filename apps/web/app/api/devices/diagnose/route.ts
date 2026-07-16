import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { requestDiagnostic } from "@/lib/repo/devices";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({ deviceId: z.string().min(1) });

/**
 * Ask a connector to run a Tally diagnostic from the dashboard.
 *
 * Sets a timestamp the connector reads on its next cycle (same handshake as
 * /api/devices/resync); it then probes Tally and uploads the report to
 * /api/devices/diagnostics, which the Connectors page displays. This exists so the
 * person sitting at the Tally PC never needs a terminal.
 */
export async function POST(req: Request) {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const ok = await requestDiagnostic(tenant.orgId, parsed.data.deviceId);
  if (!ok) {
    return NextResponse.json(
      { error: "Device not found or revoked" },
      { status: 404 }
    );
  }
  await writeAudit(tenant, "connector.diagnose", `Device ${parsed.data.deviceId}`);
  return NextResponse.json({ ok: true });
}
