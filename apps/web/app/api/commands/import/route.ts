import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { createVoucherCommand } from "@/lib/repo/commands";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

const rowSchema = z.object({
  ledger: z.string().min(1).max(200),
  debit: z.number().nonnegative().finite().default(0),
  credit: z.number().nonnegative().finite().default(0),
});

const voucherSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be yyyy-mm-dd"),
  voucherType: z.enum([
    "Payment",
    "Receipt",
    "Contra",
    "Journal",
    "Debit Note",
    "Credit Note",
    "Purchase",
    "Sales",
  ]),
  narration: z.string().max(500).optional(),
  rows: z.array(rowSchema).min(1).max(50),
});

const schema = z.object({
  vouchers: z.array(voucherSchema).min(1).max(500),
});

export async function POST(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const active = await getActiveCompany(tenant.orgId);
  if (!active) {
    return NextResponse.json({ error: "No active company" }, { status: 400 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }

  // Validate + normalize every voucher before queueing any (all-or-nothing).
  const payloads = [];
  for (let i = 0; i < parsed.data.vouchers.length; i++) {
    const v = parsed.data.vouchers[i];
    const lines = v.rows.map((r) => ({
      ledgerName: r.ledger,
      drCr: (r.debit > 0 ? "dr" : "cr") as "dr" | "cr",
      amount: r.debit > 0 ? r.debit : r.credit,
    }));
    // Each line must carry exactly one positive side.
    if (v.rows.some((r) => (r.debit > 0) === (r.credit > 0))) {
      return NextResponse.json(
        { error: `Row ${i + 1}: each line needs exactly one of debit or credit` },
        { status: 400 }
      );
    }
    const dr = lines.filter((l) => l.drCr === "dr").reduce((s, l) => s + l.amount, 0);
    const cr = lines.filter((l) => l.drCr === "cr").reduce((s, l) => s + l.amount, 0);
    if (Math.round((dr - cr) * 100) !== 0) {
      return NextResponse.json(
        { error: `Voucher ${i + 1} does not balance: debit ${dr} ≠ credit ${cr}` },
        { status: 400 }
      );
    }
    payloads.push({
      date: v.date,
      voucherKind: v.voucherType,
      narration: v.narration ?? "",
      lines,
    });
  }

  let queued = 0;
  for (const payload of payloads) {
    const res = await createVoucherCommand(
      tenant.orgId,
      tenant.userId,
      active.companyGuid,
      payload
    );
    if (!res.ok) {
      return NextResponse.json(
        { error: res.error, queued },
        { status: 400 }
      );
    }
    queued++;
  }

  await writeAudit(
    tenant,
    "voucher.import",
    `Imported ${queued} voucher(s) into ${active.companyName}`
  );

  return NextResponse.json({ success: true, count: queued });
}
