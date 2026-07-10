import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { createCompany } from "@/lib/repo/masters";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().min(1).max(200),
});

/** Create an app-owned company (book) + seed its chart of accounts. Standalone. */
export async function POST(req: Request) {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }

  const res = await createCompany(tenant.orgId, parsed.data.name);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  await writeAudit(tenant, "company.create", `Company "${parsed.data.name}"`);
  return NextResponse.json({ ok: true, companyGuid: res.companyGuid });
}
