import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { createUnit } from "@/lib/repo/inventory";

export const runtime = "nodejs";

const schema = z.object({
  companyGuid: z.string().min(1),
  name: z.string().min(1).max(100),
  formalName: z.string().max(100).optional(),
});

export async function POST(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid unit payload" }, { status: 400 });
  }

  const { tenant } = gate;
  const res = await createUnit(tenant.orgId, parsed.data.companyGuid, {
    name: parsed.data.name,
    formalName: parsed.data.formalName,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, id: res.id });
}
