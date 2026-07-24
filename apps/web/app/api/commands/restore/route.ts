import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { enqueueRestoreToTally } from "@/lib/repo/restore";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";
// Building the batch (fetch the whole book + reconcile + bulk insert) can take a
// while on a large company, so give it more room than the default.
export const maxDuration = 60;

/**
 * Back up app → Tally: queue the whole synced company (masters + vouchers) as write
 * commands the connector applies into Tally. Manager+ only; it's a bulk write.
 */
export async function POST() {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const active = await getActiveCompany(tenant.orgId);
  if (!active) {
    return NextResponse.json({ error: "No active company" }, { status: 400 });
  }

  const res = await enqueueRestoreToTally(
    tenant.orgId,
    tenant.userId,
    active.companyGuid
  );
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }

  await writeAudit(
    tenant,
    "backup.to_tally",
    `Queued backup → Tally for ${active.companyName}: ${res.result.ledgers} ledger(s) + ` +
      `${res.result.vouchers} voucher(s)` +
      (res.result.skipped ? `, ${res.result.skipped} skipped` : "")
  );

  return NextResponse.json({ success: true, ...res.result });
}
