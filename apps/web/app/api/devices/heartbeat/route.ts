import { NextResponse } from "next/server";
import { getDeviceTenant } from "@/lib/tenant";

export const runtime = "nodejs";

/**
 * Lightweight liveness ping. `getDeviceTenant` bumps the device's `lastSeenAt`, so a
 * connector that's busy inside a long sync (e.g. a big-company backfill) can keep
 * itself "online" on an independent timer — without this it would appear Offline for
 * the whole duration of the cycle, even though it's alive and working.
 */
export async function POST(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
