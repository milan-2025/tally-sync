import { NextResponse } from "next/server";
import type { PendingCommandsResponse } from "@tally-sync/shared";
import { getDeviceTenant } from "@/lib/tenant";
import { listPendingCommands } from "@/lib/repo/commands";

export const runtime = "nodejs";

/** Connector pulls pending write commands for its org to apply into Tally. */
export async function GET(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
  }
  const commands = await listPendingCommands(tenant.orgId);
  const res: PendingCommandsResponse = { commands };
  return NextResponse.json(res);
}
