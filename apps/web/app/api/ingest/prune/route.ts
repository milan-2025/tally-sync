import { NextResponse } from "next/server";
import { z } from "zod";
import { getDeviceTenant } from "@/lib/tenant";
import { connectToDatabase } from "@/lib/mongodb";
import { Voucher } from "@/lib/models";
import mongoose from "mongoose";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z.object({
  companyGuid: z.string().min(1),
  /** The COMPLETE set of voucher GUIDs currently in Tally for this company. */
  guids: z.array(z.string()).min(1),
});

/**
 * Prune vouchers that no longer exist in Tally.
 *
 * Ingest only ever upserts, so a voucher deleted or cancelled in Tally lingers here
 * forever and inflates every ledger it touched (observed: cancelled payments/receipts
 * left bank and party balances wrong). During a FULL resync the connector sends the
 * complete current GUID set; we delete any voucher for this company that isn't in it.
 *
 * Safety: `guids` must be non-empty (a full book always has vouchers), so a failed or
 * empty fetch can never wipe the collection.
 */
export async function POST(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json({ error: "Invalid device token" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  }
  const { companyGuid, guids } = parsed.data;

  await connectToDatabase();
  const res = await Voucher.deleteMany({
    orgId: new mongoose.Types.ObjectId(tenant.orgId),
    companyGuid,
    tallyGuid: { $nin: guids },
  });

  return NextResponse.json({ ok: true, deleted: res.deletedCount ?? 0 });
}
