import { NextResponse } from "next/server";
import { z } from "zod";
import { getDeviceTenant } from "@/lib/tenant";
import { saveDiagnosticReport } from "@/lib/repo/devices";

export const runtime = "nodejs";

const schema = z.object({ report: z.string().min(1).max(20000) });

/**
 * Connector uploads its Tally diagnostic report here (device-token auth), after the
 * dashboard requested one via /api/devices/diagnose. The Connectors page renders it
 * so a non-technical user can read the result — and copy it to us — without ever
 * opening a terminal on the Tally PC.
 */
export async function POST(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  }

  const ok = await saveDiagnosticReport(
    tenant.orgId,
    tenant.deviceId,
    parsed.data.report
  );
  if (!ok) {
    return NextResponse.json({ error: "Device not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
