import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/tenant";
import { deleteLedger } from "@/lib/repo/masters";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

/** Delete a ledger. Fails if used in vouchers. */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const url = new URL(req.url);
  const companyGuid = url.searchParams.get("companyGuid");
  if (!companyGuid) {
    return NextResponse.json({ error: "companyGuid is required" }, { status: 400 });
  }

  const { id } = await params;
  const res = await deleteLedger(tenant.orgId, companyGuid, id);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  
  await writeAudit(tenant, "master.delete", `Ledger ID: ${id}`);
  return NextResponse.json({ ok: true });
}
