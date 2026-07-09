import mongoose from "mongoose";
import type { GroupDTO, LedgerDTO, VoucherDTO } from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import {
  Ledger,
  Voucher,
  SyncState,
  TallyCompany,
  TallyGroup,
} from "@/lib/models";

/**
 * Tenant-scoped WRITE access. Every function takes `tenantId` (the org's id) as
 * its first argument and injects it into every write. Routes must never call a
 * Mongoose model directly — a raw model query outside this layer is a security
 * bug (MongoDB has no row-level security).
 */

function oid(tenantId: string) {
  return new mongoose.Types.ObjectId(tenantId);
}

export interface IngestResult {
  upserted: number;
  modified: number;
}

/** Upsert a batch of ledgers for one org+company, keyed on the unique index. */
export async function upsertLedgers(
  tenantId: string,
  companyGuid: string,
  records: LedgerDTO[]
): Promise<IngestResult> {
  await connectToDatabase();
  if (records.length === 0) return { upserted: 0, modified: 0 };

  const orgId = oid(tenantId);
  const now = new Date();
  const ops = records.map((r) => ({
    updateOne: {
      filter: { orgId, companyGuid, tallyGuid: r.tallyGuid },
      update: {
        $set: {
          orgId,
          companyGuid,
          tallyGuid: r.tallyGuid,
          name: r.name,
          parent: r.parent,
          closingBalance: r.closingBalance,
          openingBalance: r.openingBalance,
          alterId: r.alterId,
          gstin: r.gstin,
          state: r.state,
          pan: r.pan,
          updatedAt: now,
        },
      },
      upsert: true,
    },
  }));

  const res = await Ledger.bulkWrite(ops, { ordered: false });
  return { upserted: res.upsertedCount, modified: res.modifiedCount };
}

/** Upsert a batch of groups for one org+company, keyed on the unique index. */
export async function upsertGroups(
  tenantId: string,
  companyGuid: string,
  records: GroupDTO[]
): Promise<IngestResult> {
  await connectToDatabase();
  if (records.length === 0) return { upserted: 0, modified: 0 };

  const orgId = oid(tenantId);
  const now = new Date();
  const ops = records.map((r) => ({
    updateOne: {
      filter: { orgId, companyGuid, tallyGuid: r.tallyGuid },
      update: {
        $set: {
          orgId,
          companyGuid,
          tallyGuid: r.tallyGuid,
          name: r.name,
          parent: r.parent,
          isRevenue: r.isRevenue,
          isDeemedPositive: r.isDeemedPositive,
          alterId: r.alterId,
          updatedAt: now,
        },
      },
      upsert: true,
    },
  }));

  const res = await TallyGroup.bulkWrite(ops, { ordered: false });
  return { upserted: res.upsertedCount, modified: res.modifiedCount };
}

/** Upsert a batch of vouchers for one org+company, keyed on the unique index. */
export async function upsertVouchers(
  tenantId: string,
  companyGuid: string,
  records: VoucherDTO[]
): Promise<IngestResult> {
  await connectToDatabase();
  if (records.length === 0) return { upserted: 0, modified: 0 };

  const orgId = oid(tenantId);
  const now = new Date();
  const ops = records.map((r) => ({
    updateOne: {
      filter: { orgId, companyGuid, tallyGuid: r.tallyGuid },
      update: {
        $set: {
          orgId,
          companyGuid,
          tallyGuid: r.tallyGuid,
          date: new Date(r.date),
          voucherType: r.voucherType,
          voucherNumber: r.voucherNumber,
          partyName: r.partyName,
          amount: r.amount,
          narration: r.narration,
          alterId: r.alterId,
          entries: r.entries ?? [],
          taxBreakups: r.taxBreakups ?? [],
          tdsBreakups: r.tdsBreakups ?? [],
          updatedAt: now,
        },
      },
      upsert: true,
    },
  }));

  const res = await Voucher.bulkWrite(ops, { ordered: false });
  return { upserted: res.upsertedCount, modified: res.modifiedCount };
}

/** Record that a Tally company belongs to this org (idempotent). */
export async function upsertCompany(
  tenantId: string,
  companyGuid: string,
  companyName: string
): Promise<void> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  await TallyCompany.updateOne(
    { orgId, companyGuid },
    {
      $set: { companyName, updatedAt: new Date() },
      // isActive is user-controlled; only default it on first insert.
      $setOnInsert: { orgId, companyGuid, isActive: true },
    },
    { upsert: true }
  );
}

/** Advance the delta-sync watermark for an entity type after a successful push. */
export async function advanceSyncState(
  tenantId: string,
  companyGuid: string,
  entityType: string,
  maxAlterId: number
): Promise<void> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  await SyncState.updateOne(
    { orgId, companyGuid, entityType },
    {
      $max: { lastAlterId: maxAlterId },
      $set: { lastSyncedAt: new Date() },
      $setOnInsert: { orgId, companyGuid, entityType },
    },
    { upsert: true }
  );
}
