import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { setFinancialYearStatus } from "@/lib/repo/financial-years";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({
  label: z.string().min(1).max(20),
  status: z.enum(["open", "closed"]),
});

/** Open or close a financial year for the active book (closing = period lock). */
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

  const active = await getActiveCompany(tenant.orgId);
  if (!active) {
    return NextResponse.json({ error: "No active company" }, { status: 400 });
  }

  const ok = await setFinancialYearStatus(
    tenant.orgId,
    active.companyGuid,
    parsed.data.label,
    parsed.data.status
  );
  if (!ok) {
    return NextResponse.json({ error: "Financial year not found" }, { status: 404 });
  }
  await writeAudit(
    tenant,
    "fy.status",
    `${parsed.data.label} → ${parsed.data.status}`
  );
  return NextResponse.json({ ok: true });
}
