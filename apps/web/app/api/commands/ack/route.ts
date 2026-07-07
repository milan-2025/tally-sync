import { NextResponse } from "next/server";
import { z } from "zod";
import { getDeviceTenant } from "@/lib/tenant";
import { ackCommands } from "@/lib/repo/commands";

export const runtime = "nodejs";

const schema = z.object({
  acks: z
    .array(
      z.object({
        commandId: z.string().min(1),
        status: z.enum(["applied", "failed"]),
        tally: z
          .object({
            created: z.number(),
            altered: z.number(),
            lastVchId: z.string().optional(),
          })
          .optional(),
        error: z.string().max(2000).optional(),
      })
    )
    .max(100),
});

/** Connector reports the outcome of applying each command. */
export async function POST(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const updated = await ackCommands(tenant.orgId, parsed.data.acks);
  return NextResponse.json({ ok: true, updated });
}
