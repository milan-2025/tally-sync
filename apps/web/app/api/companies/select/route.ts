import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTenant } from "@/lib/tenant";
import { setActiveCompany } from "@/lib/repo/companies";

export const runtime = "nodejs";

const schema = z.object({ companyGuid: z.string().min(1) });

/** Dashboard picks which company the connector should sync. */
export async function POST(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const ok = await setActiveCompany(tenant.orgId, parsed.data.companyGuid);
  if (!ok) {
    return NextResponse.json({ error: "Company not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
