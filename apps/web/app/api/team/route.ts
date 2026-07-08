import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { addTeamMember } from "@/lib/repo/team";
import { writeAudit } from "@/lib/repo/audit";
import { ASSIGNABLE_ROLES } from "@/lib/permissions";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().max(120).optional(),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
  role: z.enum(ASSIGNABLE_ROLES),
});

/** Owner adds a teammate with a role. */
export async function POST(req: Request) {
  const gate = await requireCapability("admin");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }

  const res = await addTeamMember(tenant.orgId, parsed.data);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 409 });
  }
  await writeAudit(
    tenant,
    "team.add",
    `${parsed.data.email} as ${parsed.data.role}`
  );
  return NextResponse.json({ ok: true });
}
