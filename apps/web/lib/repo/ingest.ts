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

/**
 * Upsert a batch of ledgers for one org+company, keyed on the unique index.
 *
 * `openingAsOf` is the date the incoming `openingBalance` figures are stated as at —
 * i.e. the start of the Tally period the connector read them under. It governs whether
 * we accept those openings at all:
 *
 *  - **omitted** (a delta cycle, basis unknown) → openings are left untouched.
 *  - **wider or equal** to what we already have (an earlier basis) → accept; this is a
 *    better foundation and lets us answer earlier dates.
 *  - **narrower** (a later basis, e.g. someone had only the current FY open in Tally)
 *    → REJECT the openings and keep the existing basis. Otherwise a casual resync on a
 *    narrow window would redefine every opening and silently double-count the history
 *    we already hold.
 *
 * Closing balances and the rest of the ledger always update — but closings are NOT
 * period-independent: Tally states a P&L ledger's closing as the activity WITHIN the
 * loaded period. So whenever a basis is reported we also record it as the company's
 * `closingFrom` — even when the openings themselves are rejected — so reconciliation
 * can compare P&L ledgers over the window the closings actually cover. (Without this,
 * a resync on a narrowed period made every income/expense ledger "mismatch" and the
 * gate blocked all date-filtered reports.)
 */
export async function upsertLedgers(
  tenantId: string,
  companyGuid: string,
  records: LedgerDTO[],
  openingAsOf?: string
): Promise<IngestResult> {
  await connectToDatabase();
  if (records.length === 0) return { upserted: 0, modified: 0 };

  const orgId = oid(tenantId);
  const now = new Date();

  const incoming = openingAsOf ? new Date(`${openingAsOf}T00:00:00.000Z`) : null;
  const company = await TallyCompany.findOne({ orgId, companyGuid })
    .select("openingAsOf")
    .lean();
  const existing = company?.openingAsOf ? new Date(company.openingAsOf) : null;

  // Accept openings only when we know their basis AND it isn't a downgrade.
  const acceptOpenings =
    !!incoming && !Number.isNaN(incoming.getTime()) && (!existing || incoming <= existing);

  const ops = records.map((r) => {
    const $set: Record<string, unknown> = {
      orgId,
      companyGuid,
      tallyGuid: r.tallyGuid,
      name: r.name,
      parent: r.parent,
      closingBalance: r.closingBalance,
      alterId: r.alterId,
      gstin: r.gstin,
      state: r.state,
      pan: r.pan,
      updatedAt: now,
    };
    if (acceptOpenings) $set.openingBalance = r.openingBalance;
    return {
      updateOne: {
        filter: { orgId, companyGuid, tallyGuid: r.tallyGuid },
        // A brand-new ledger still needs a value, even if we're not trusting the
        // basis for updates.
        update: acceptOpenings
          ? { $set }
          : { $set, $setOnInsert: { openingBalance: r.openingBalance } },
        upsert: true,
      },
    };
  });

  const res = await Ledger.bulkWrite(ops, { ordered: false });
  if (incoming && !Number.isNaN(incoming.getTime())) {
    // The closings we just wrote were computed by Tally over the period starting at
    // `incoming` — record that basis regardless of whether the openings were accepted.
    const $set: Record<string, unknown> = { closingFrom: incoming };
    if (acceptOpenings) $set.openingAsOf = incoming;
    await TallyCompany.updateOne({ orgId, companyGuid }, { $set });
  }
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
  const ops = records.map((r) => {
    const $set: Record<string, unknown> = {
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
      // Optional/cancelled vouchers exist in the book but post nothing in Tally;
      // derived balances filter on these flags. Old connectors omit them → false.
      isOptional: r.isOptional ?? false,
      isCancelled: r.isCancelled ?? false,
      updatedAt: now,
    };

    // NEVER clobber ledger lines with an empty list.
    //
    // Tally only populates a voucher's ledger entries when the voucher falls inside
    // the company's currently-loaded period; ask for an out-of-period voucher and it
    // returns the header (date/number/amount) with NO lines. Blindly `$set`-ting
    // `entries: []` then destroys lines we had already stored correctly — turning a
    // fetch gap into permanent data loss, and silently breaking every derived balance.
    // An empty list is "Tally told us nothing", not "this voucher has no lines".
    if (r.entries && r.entries.length > 0) $set.entries = r.entries;
    if (r.taxBreakups && r.taxBreakups.length > 0) $set.taxBreakups = r.taxBreakups;
    if (r.tdsBreakups && r.tdsBreakups.length > 0) $set.tdsBreakups = r.tdsBreakups;
    // Same never-clobber rule: an out-of-period fetch returns hollow vouchers with
    // no batch allocations, which must not erase order links we already hold.
    if (r.orderRefs && r.orderRefs.length > 0) $set.orderRefs = r.orderRefs;

    return {
      updateOne: {
        filter: { orgId, companyGuid, tallyGuid: r.tallyGuid },
        // $setOnInsert seeds the arrays for brand-new vouchers, so a first-time
        // voucher that genuinely arrived without lines still has a valid empty array.
        update: {
          $set,
          $setOnInsert: {
            ...(r.entries && r.entries.length > 0 ? {} : { entries: [] }),
            ...(r.taxBreakups && r.taxBreakups.length > 0 ? {} : { taxBreakups: [] }),
            ...(r.tdsBreakups && r.tdsBreakups.length > 0 ? {} : { tdsBreakups: [] }),
          },
        },
        upsert: true,
      },
    };
  });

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
