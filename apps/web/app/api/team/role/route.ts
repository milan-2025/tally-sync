import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { setMemberRole } from "@/lib/repo/team";
import { writeAudit } from "@/lib/repo/audit";
import { ASSIGNABLE_ROLES } from "@/lib/permissions";

export const runtime = "nodejs";

const schema = z.object({
  userId: z.string().min(1),
  role: z.enum(ASSIGNABLE_ROLES),
});

/** Owner changes a teammate's role (owners are never affected). */
export async function POST(req: Request) {
  const gate = await requireCapability("admin");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const ok = await setMemberRole(tenant.orgId, parsed.data.userId, parsed.data.role);
  if (!ok) {
    return NextResponse.json(
      { error: "User not found (owners can't be changed)" },
      { status: 404 }
    );
  }
  await writeAudit(tenant, "team.role", `${parsed.data.userId} → ${parsed.data.role}`);
  return NextResponse.json({ ok: true });
}
