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

const itemSchema = z.object({
  stockItem: z.string().min(1).max(200),
  quantity: z.number().positive().finite(),
  rate: z.number().nonnegative().finite(),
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
    lines: z.array(lineSchema).min(1).max(50),
    items: z.array(itemSchema).max(100).optional(),
    itemLedger: z.string().max(200).optional(),
    unit: z.string().max(40).optional(),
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

  const { lines, items, itemLedger, voucherKind } = parsed.data.payload;

  // Item invoices are Purchase/Sales only and need an accounting ledger.
  if (items && items.length > 0) {
    if (voucherKind !== "Purchase" && voucherKind !== "Sales") {
      return NextResponse.json(
        { error: "Item invoices are only for Purchase or Sales." },
        { status: 400 }
      );
    }
    if (!itemLedger || !itemLedger.trim()) {
      return NextResponse.json(
        { error: "Item invoices need a purchase/sales ledger." },
        { status: 400 }
      );
    }
  }

  // Double-entry must balance. Items are debited on Purchase, credited on Sales.
  const itemsTotal = (items ?? []).reduce((s, i) => s + i.amount, 0);
  const dr =
    lines.filter((l) => l.drCr === "dr").reduce((s, l) => s + l.amount, 0) +
    (voucherKind === "Purchase" ? itemsTotal : 0);
  const cr =
    lines.filter((l) => l.drCr === "cr").reduce((s, l) => s + l.amount, 0) +
    (voucherKind === "Sales" ? itemsTotal : 0);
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
