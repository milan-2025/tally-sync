import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTenant } from "@/lib/tenant";
import { createLedgerCommand } from "@/lib/repo/commands";

export const runtime = "nodejs";

const schema = z.object({
  companyGuid: z.string().min(1),
  payload: z.object({
    masterKind: z.enum(["customer", "supplier", "bank", "expense", "ledger"]),
    name: z.string().min(1).max(200),
    parent: z.string().min(1).max(100),
    billwise: z.boolean().optional(),
    openingBalance: z.number().finite().optional(),
  }),
});

/** Dashboard enqueues a master (ledger) for the connector to create in Tally. */
export async function POST(req: Request) {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }

  const res = await createLedgerCommand(
    tenant.orgId,
    tenant.userId,
    parsed.data.companyGuid,
    parsed.data.payload
  );
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, commandId: res.commandId });
}
