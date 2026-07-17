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
  /** Voucher GUIDs Tally returned for the window below. */
  guids: z.array(z.string()).min(1),
  /** The window this fetch actually covers (ISO yyyy-mm-dd). REQUIRED — see below. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * Prune vouchers that no longer exist in Tally — STRICTLY within the window the
 * connector actually saw.
 *
 * Why the window matters (learned the hard way): Tally's voucher collection returns
 * only the vouchers in its CURRENTLY LOADED PERIOD, ignoring the date range we ask
 * for. An earlier version of this endpoint deleted everything not in the returned
 * GUID set — so when Tally happened to be loaded on the current financial year, it
 * wiped an entire prior year of history. Never again: we only delete inside
 * [from, to], the range the fetch demonstrably covers, so vouchers outside the loaded
 * period are left untouched.
 *
 * Safety: `guids` must be non-empty and the window is required, so a failed or
 * period-limited fetch can never wipe data outside what it saw.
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
  const { companyGuid, guids, from, to } = parsed.data;

  await connectToDatabase();
  const res = await Voucher.deleteMany({
    orgId: new mongoose.Types.ObjectId(tenant.orgId),
    companyGuid,
    date: {
      $gte: new Date(`${from}T00:00:00.000Z`),
      $lte: new Date(`${to}T23:59:59.999Z`),
    },
    tallyGuid: { $nin: guids },
  });

  return NextResponse.json({ ok: true, deleted: res.deletedCount ?? 0 });
}
