import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { createNextFinancialYear } from "@/lib/repo/financial-years";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

/** Create the financial year after the active book's latest one. */
export async function POST() {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const active = await getActiveCompany(tenant.orgId);
  if (!active) {
    return NextResponse.json({ error: "No active company" }, { status: 400 });
  }

  const res = await createNextFinancialYear(tenant.orgId, active.companyGuid);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  await writeAudit(tenant, "fy.create", `Financial year ${res.label}`);
  return NextResponse.json({ ok: true, label: res.label });
}
