import { NextResponse } from "next/server";
import { z } from "zod";
import type { IngestResponse } from "@tally-sync/shared";
import { getDeviceTenant } from "@/lib/tenant";
import {
  upsertLedgers,
  upsertVouchers,
  upsertGroups,
  upsertCompany,
  advanceSyncState,
} from "@/lib/repo/ingest";

export const runtime = "nodejs";

const ledgerSchema = z.object({
  tallyGuid: z.string().min(1),
  name: z.string(),
  parent: z.string().default(""),
  closingBalance: z.number(),
  openingBalance: z.number(),
  alterId: z.number(),
});

const groupSchema = z.object({
  tallyGuid: z.string().min(1),
  name: z.string(),
  parent: z.string().default(""),
  isRevenue: z.boolean(),
  isDeemedPositive: z.boolean(),
  alterId: z.number(),
});

const voucherSchema = z.object({
  tallyGuid: z.string().min(1),
  date: z.string(),
  voucherType: z.string().default(""),
  voucherNumber: z.string().default(""),
  partyName: z.string().default(""),
  amount: z.number(),
  narration: z.string().default(""),
  alterId: z.number(),
  entries: z
    .array(z.object({ ledgerName: z.string(), amount: z.number() }))
    .default([]),
  /** Tally excludes Optional/cancelled vouchers from balances — so do we. */
  isOptional: z.boolean().optional(),
  isCancelled: z.boolean().optional(),
  /** Order numbers this voucher was booked against (order↔bill linking). */
  orderRefs: z.array(z.string()).optional(),
});

// `tenantId` is accepted for convenience but IGNORED — the org is derived from
// the authenticated device token, never from the body.
const payloadSchema = z.discriminatedUnion("entityType", [
  z.object({
    tenantId: z.string().optional(),
    companyGuid: z.string().min(1),
    companyName: z.string().default(""),
    entityType: z.literal("ledger"),
    records: z.array(ledgerSchema),
    maxAlterId: z.number(),
    /** Date the opening balances are stated as at (see upsertLedgers). */
    openingAsOf: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
  z.object({
    tenantId: z.string().optional(),
    companyGuid: z.string().min(1),
    companyName: z.string().default(""),
    entityType: z.literal("voucher"),
    records: z.array(voucherSchema),
    maxAlterId: z.number(),
  }),
  z.object({
    tenantId: z.string().optional(),
    companyGuid: z.string().min(1),
    companyName: z.string().default(""),
    entityType: z.literal("group"),
    records: z.array(groupSchema),
    maxAlterId: z.number(),
  }),
]);

export async function POST(req: Request) {
  const tenant = await getDeviceTenant(req.headers.get("authorization"));
  if (!tenant) {
    return NextResponse.json(
      { error: "Invalid or revoked device token" },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { orgId } = tenant;
  const { companyGuid, companyName, entityType, records, maxAlterId } =
    parsed.data;
  const openingAsOf =
    parsed.data.entityType === "ledger" ? parsed.data.openingAsOf : undefined;

  await upsertCompany(orgId, companyGuid, companyName || companyGuid);

  const result =
    entityType === "ledger"
      ? await upsertLedgers(orgId, companyGuid, records, openingAsOf)
      : entityType === "group"
        ? await upsertGroups(orgId, companyGuid, records)
        : await upsertVouchers(orgId, companyGuid, records);

  // Always record that a sync happened (updates lastSyncedAt), even if the
  // batch's maxAlterId is 0 — otherwise the dashboard shows "last sync never"
  // despite data flowing in.
  await advanceSyncState(orgId, companyGuid, entityType, Math.max(0, maxAlterId));

  const res: IngestResponse = {
    ok: true,
    upserted: result.upserted,
    modified: result.modified,
    entityType,
  };
  return NextResponse.json(res);
}
