import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { createVoucherCommand } from "@/lib/repo/commands";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const lineSchema = z.object({
  ledgerName: z.string().min(1).max(200),
  drCr: z.enum(["dr", "cr"]),
  amount: z.number().positive().finite(),
});

const schema = z.object({
  companyGuid: z.string().min(1),
  payload: z.object({
    voucherKind: z.enum([
      "Payment",
      "Receipt",
      "Contra",
      "Journal",
      "Debit Note",
      "Credit Note",
      "Purchase",
      "Sales",
    ]),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be yyyy-mm-dd"),
    narration: z.string().max(500).optional(),
    lines: z.array(lineSchema).min(2).max(50),
  }),
});

/** Dashboard enqueues a voucher for the connector to post into Tally. */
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

  // Double-entry must balance: total debit == total credit.
  const { lines } = parsed.data.payload;
  const dr = lines
    .filter((l) => l.drCr === "dr")
    .reduce((s, l) => s + l.amount, 0);
  const cr = lines
    .filter((l) => l.drCr === "cr")
    .reduce((s, l) => s + l.amount, 0);
  if (Math.round((dr - cr) * 100) !== 0) {
    return NextResponse.json(
      { error: `Debit (${dr}) and credit (${cr}) must be equal` },
      { status: 400 }
    );
  }

  const res = await createVoucherCommand(
    tenant.orgId,
    tenant.userId,
    parsed.data.companyGuid,
    parsed.data.payload
  );
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  await writeAudit(
    tenant,
    "voucher.create",
    `${parsed.data.payload.voucherKind} on ${parsed.data.payload.date} — ₹${dr}`
  );
  return NextResponse.json({ ok: true, commandId: res.commandId });
}
