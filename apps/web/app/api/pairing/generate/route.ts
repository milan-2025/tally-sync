import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/tenant";
import { generatePairingCode } from "@/lib/repo/pairing";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

/** Dashboard user creates a one-time pairing code for their org. */
export async function POST() {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const { code, expiresAt } = await generatePairingCode(tenant.orgId);
  await writeAudit(tenant, "connector.pairing_code", "Generated a pairing code");
  return NextResponse.json({ code, expiresAt: expiresAt.toISOString() });
}
