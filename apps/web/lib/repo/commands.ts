import mongoose from "mongoose";
import type {
  CommandAckItem,
  WriteCommandDTO,
  WriteCommandKind,
  WriteLedgerPayload,
  WriteVoucherPayload,
} from "@tally-sync/shared";
import { connectToDatabase } from "@/lib/mongodb";
import { WriteCommand, TallyCompany } from "@/lib/models";

/**
 * Tenant-scoped write-command queue. The dashboard enqueues commands; the
 * connector pulls pending ones, applies them to Tally, and acks the result.
 * Tally remains the source of truth — this is just the outbound queue.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface CommandView {
  id: string;
  commandId: string;
  companyGuid: string;
  companyName: string;
  kind: string;
  status: string;
  payload: WriteVoucherPayload | WriteLedgerPayload;
  lastError: string | null;
  createdAt: string;
  appliedAt: string | null;
}

/** Enqueue a command for a company owned by this org. Shared by all kinds. */
async function enqueue(
  tenantId: string,
  userId: string,
  companyGuid: string,
  kind: WriteCommandKind,
  payload: WriteVoucherPayload | WriteLedgerPayload
): Promise<{ ok: true; commandId: string } | { ok: false; error: string }> {
  await connectToDatabase();
  const orgId = oid(tenantId);

  // The company must belong to this org (never trust a body-supplied guid alone).
  const company = await TallyCompany.findOne({ orgId, companyGuid }).lean();
  if (!company) return { ok: false, error: "Unknown company" };

  const commandId = crypto.randomUUID();
  await WriteCommand.create({
    orgId,
    companyGuid,
    companyName: company.companyName,
    commandId,
    kind,
    payload,
    status: "pending",
    createdBy: oid(userId),
  });
  return { ok: true, commandId };
}

export function createVoucherCommand(
  tenantId: string,
  userId: string,
  companyGuid: string,
  payload: WriteVoucherPayload
) {
  return enqueue(tenantId, userId, companyGuid, "voucher.create", payload);
}

export function alterVoucherCommand(
  tenantId: string,
  userId: string,
  companyGuid: string,
  payload: WriteVoucherPayload
) {
  return enqueue(tenantId, userId, companyGuid, "voucher.alter", payload);
}

export function createLedgerCommand(
  tenantId: string,
  userId: string,
  companyGuid: string,
  payload: WriteLedgerPayload
) {
  return enqueue(tenantId, userId, companyGuid, "ledger.create", payload);
}

/** Pending commands for a connector to apply, oldest first (FIFO). */
export async function listPendingCommands(
  tenantId: string
): Promise<WriteCommandDTO[]> {
  await connectToDatabase();
  const docs = await WriteCommand.find({
    orgId: oid(tenantId),
    status: "pending",
  })
    .sort({ createdAt: 1 })
    .limit(50)
    .lean();
  return docs.map((d) => ({
    commandId: d.commandId,
    companyGuid: d.companyGuid,
    companyName: d.companyName,
    kind: d.kind,
    payload: d.payload,
  })) as WriteCommandDTO[];
}

/** Apply the connector's acks (status + tally result / error). */
export async function ackCommands(
  tenantId: string,
  acks: CommandAckItem[]
): Promise<number> {
  await connectToDatabase();
  const orgId = oid(tenantId);
  let updated = 0;
  for (const a of acks) {
    const res = await WriteCommand.updateOne(
      { orgId, commandId: a.commandId, status: "pending" },
      {
        $set: {
          status: a.status,
          lastError: a.status === "failed" ? a.error ?? "Unknown error" : null,
          tallyResult: a.tally ?? null,
          appliedAt: a.status === "applied" ? new Date() : null,
        },
        $inc: { attempts: 1 },
      }
    );
    updated += res.modifiedCount;
  }
  return updated;
}

/** Recent commands for the dashboard status list, optionally filtered by kind. */
export async function listRecentCommands(
  tenantId: string,
  companyGuid?: string,
  kind?: WriteCommandKind
): Promise<CommandView[]> {
  await connectToDatabase();
  const filter: Record<string, unknown> = { orgId: oid(tenantId) };
  if (companyGuid) filter.companyGuid = companyGuid;
  if (kind) filter.kind = kind;
  const docs = await WriteCommand.find(filter)
    .sort({ createdAt: -1 })
    .limit(25)
    .lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    commandId: d.commandId,
    companyGuid: d.companyGuid,
    companyName: d.companyName,
    kind: d.kind,
    status: d.status,
    payload: d.payload as WriteVoucherPayload | WriteLedgerPayload,
    lastError: d.lastError ?? null,
    createdAt: d.createdAt.toISOString(),
    appliedAt: d.appliedAt?.toISOString() ?? null,
  }));
}
