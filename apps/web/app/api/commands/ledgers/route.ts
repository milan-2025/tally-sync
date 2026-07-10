import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { createLedger } from "@/lib/repo/masters";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const schema = z.object({
  companyGuid: z.string().min(1),
  payload: z.object({
    masterKind: z.enum(["customer", "supplier", "bank", "expense", "ledger"]),
    name: z.string().min(1).max(200),
    parent: z.string().min(1).max(100),
    billwise: z.boolean().optional(),
    openingBalance: z.number().finite().optional(),
    pan: z.string().max(20).optional(),
    gstin: z.string().max(15).optional(),
    state: z.string().max(50).optional(),
  }),
});

/** Create a ledger (master) directly in the book. Standalone — no connector. */
export async function POST(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }

  const res = await createLedger(
    tenant.orgId,
    parsed.data.companyGuid,
    parsed.data.payload
  );
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  await writeAudit(
    tenant,
    "master.create",
    `${parsed.data.payload.masterKind}: ${parsed.data.payload.name} (${parsed.data.payload.parent})`
  );
  return NextResponse.json({ ok: true, ledgerId: res.ledgerId });
}
