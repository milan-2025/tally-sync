import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/tenant";
import { getDeviceResyncStatus } from "@/lib/repo/devices";

export const runtime = "nodejs";

/**
 * The Connectors page polls this while a resync is running, to drive the progress
 * bar without reloading the whole page. Returns the device's current progress,
 * completion time, and last-seen.
 */
export async function GET(req: Request) {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const deviceId = new URL(req.url).searchParams.get("deviceId");
  if (!deviceId) {
    return NextResponse.json({ error: "deviceId required" }, { status: 400 });
  }

  const status = await getDeviceResyncStatus(tenant.orgId, deviceId);
  if (!status) {
    return NextResponse.json({ error: "Device not found" }, { status: 404 });
  }
  return NextResponse.json(status);
}
