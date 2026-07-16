import { NextResponse } from "next/server";
import { z } from "zod";
import { getDeviceTenant } from "@/lib/tenant";
import { saveResyncProgress } from "@/lib/repo/devices";

export const runtime = "nodejs";

const schema = z.object({
  phase: z.enum(["starting", "accounts", "transactions", "done"]),
  company: z.string().default(""),
  companyIndex: z.number().int().nonnegative().default(0),
  companyCount: z.number().int().nonnegative().default(0),
  ledgers: z.number().int().nonnegative().default(0),
  vouchers: z.number().int().nonnegative().default(0),
  fraction: z.number().min(0).max(1).default(0),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

/**
 * The connector posts live resync progress here (device-token auth) so the dashboard
 * can render a progress bar and a "Completed" state. Best-effort on the connector
 * side — a failure here never breaks the sync.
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

  const ok = await saveResyncProgress(tenant.orgId, tenant.deviceId, parsed.data);
  if (!ok) {
    return NextResponse.json({ error: "Device not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
