import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { postVoucher } from "@/lib/repo/postings";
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
  hsnCode: z.string().max(20).optional(),
});

const taxBreakupSchema = z.object({
  taxRate: z.number().nonnegative(),
  taxableValue: z.number().nonnegative(),
  igstAmount: z.number().nonnegative(),
  cgstAmount: z.number().nonnegative(),
  sgstAmount: z.number().nonnegative(),
  hsnCode: z.string().max(20).optional(),
});

const tdsBreakupSchema = z.object({
  sectionCode: z.string().min(1),
  deducteePan: z.string().optional(),
  taxableValue: z.number().nonnegative(),
  tdsAmount: z.number().nonnegative(),
  rate: z.number().nonnegative(),
  ledgerName: z.string().min(1),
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
    taxBreakups: z.array(taxBreakupSchema).optional(),
    tdsBreakups: z.array(tdsBreakupSchema).optional(),
    partyGstin: z.string().max(15).optional(),
    placeOfSupply: z.string().max(50).optional(),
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

  const { lines, items, voucherKind } = parsed.data.payload;

  // Post directly into the book (the engine re-validates balance + ledgers exist).
  const res = await postVoucher(
    { orgId: tenant.orgId },
    parsed.data.companyGuid,
    parsed.data.payload
  );
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }

  const dr = lines.filter((l) => l.drCr === "dr").reduce((s, l) => s + l.amount, 0);
  await writeAudit(
    tenant,
    "voucher.create",
    `${voucherKind} ${res.voucherNumber} on ${parsed.data.payload.date} — ₹${dr}`
  );
  return NextResponse.json({ ok: true, voucherNumber: res.voucherNumber });
}
