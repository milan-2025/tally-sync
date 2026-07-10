import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { writeAudit } from "@/lib/repo/audit";
import { Voucher } from "@/lib/models";
import { connectToDatabase } from "@/lib/mongodb";
import { postVoucher } from "@/lib/repo/postings";
import type { WriteVoucherPayload } from "@tally-sync/shared";

export const runtime = "nodejs";

const schema = z.object({
  companyGuid: z.string().min(1),
});

/** Reverse a voucher by creating a Journal entry with inverted dr/cr. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
  }

  await connectToDatabase();
  const { id } = await params;
  
  const original = await Voucher.findOne({
    _id: id,
    orgId: tenant.orgId,
    companyGuid: parsed.data.companyGuid,
  }).lean();

  if (!original) {
    return NextResponse.json({ error: "Original voucher not found." }, { status: 404 });
  }

  // Create a payload for a Journal voucher with inverted entries
  const lines = original.entries.map((entry) => ({
    ledgerName: entry.ledgerName,
    // If original amount is positive (Dr), inverted should be Cr (negative). 
    // In WriteVoucherPayload, we use absolute amount and drCr field.
    drCr: entry.amount > 0 ? ("cr" as const) : ("dr" as const),
    amount: Math.abs(entry.amount),
  }));

  const payload: WriteVoucherPayload = {
    voucherKind: "Journal",
    date: new Date().toISOString().slice(0, 10), // Use today's date for reversal
    narration: `Reversal of ${original.voucherType} #${original.voucherNumber}`,
    lines,
  };

  const res = await postVoucher({ orgId: tenant.orgId.toString() }, parsed.data.companyGuid, payload);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }

  await writeAudit(
    tenant,
    "voucher.reverse",
    `Reversed ${original.voucherType} ${original.voucherNumber}`
  );

  return NextResponse.json({ ok: true, voucherId: res.voucherId });
}
