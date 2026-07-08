import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { setActiveCompany } from "@/lib/repo/companies";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({ companyGuid: z.string().min(1) });

/** Dashboard picks which company the connector should sync. */
export async function POST(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const ok = await setActiveCompany(tenant.orgId, parsed.data.companyGuid);
  if (!ok) {
    return NextResponse.json({ error: "Company not found" }, { status: 404 });
  }
  await writeAudit(tenant, "company.select", parsed.data.companyGuid);
  return NextResponse.json({ ok: true });
}
