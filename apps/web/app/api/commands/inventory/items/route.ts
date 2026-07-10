import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { createStockItem } from "@/lib/repo/inventory";

export const runtime = "nodejs";

const schema = z.object({
  companyGuid: z.string().min(1),
  name: z.string().min(1).max(200),
  unit: z.string().min(1).max(50),
  openingBalance: z.number().nonnegative().optional(),
  openingRate: z.number().nonnegative().optional(),
  openingValue: z.number().nonnegative().optional(),
  hsnCode: z.string().max(20).optional(),
});

export async function POST(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid stock item payload" }, { status: 400 });
  }

  const { tenant } = gate;
  const res = await createStockItem(tenant.orgId, parsed.data.companyGuid, parsed.data);

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, id: res.id });
}
