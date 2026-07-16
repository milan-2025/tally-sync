import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Device } from "@/lib/models";
import type { ResyncProgress } from "@tally-sync/shared";

/** Tenant-scoped device management for the Connectors settings page. */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface DeviceView {
  id: string;
  label: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  resyncRequestedAt: string | null;
  resyncProgress: ResyncProgress | null;
  resyncCompletedAt: string | null;
  diagnosticRequestedAt: string | null;
  diagnosticReport: string | null;
  diagnosticAt: string | null;
  createdAt: string;
}

export async function listDevices(tenantId: string): Promise<DeviceView[]> {
  await connectToDatabase();
  const docs = await Device.find({ orgId: oid(tenantId) })
    .sort({ createdAt: -1 })
    .lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    label: d.label,
    lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
    revokedAt: d.revokedAt?.toISOString() ?? null,
    resyncRequestedAt: d.resyncRequestedAt?.toISOString() ?? null,
    resyncProgress: (d.resyncProgress as ResyncProgress | null) ?? null,
    resyncCompletedAt: d.resyncCompletedAt?.toISOString() ?? null,
    diagnosticRequestedAt: d.diagnosticRequestedAt?.toISOString() ?? null,
    diagnosticReport: d.diagnosticReport ?? null,
    diagnosticAt: d.diagnosticAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  }));
}

/**
 * Request a full resync for one device. The connector picks this timestamp up on
 * its next company report and does a one-time full reload. Scoped to the org so
 * you can't poke another tenant's connector; no-op on a revoked device.
 */
export async function requestResync(
  tenantId: string,
  deviceId: string
): Promise<boolean> {
  await connectToDatabase();
  const res = await Device.updateOne(
    { _id: oid(deviceId), orgId: oid(tenantId), revokedAt: null },
    // Clear any previous progress/completion so the UI starts a fresh bar.
    {
      $set: {
        resyncRequestedAt: new Date(),
        resyncProgress: null,
        resyncCompletedAt: null,
      },
    }
  );
  return res.modifiedCount > 0;
}

/** Connector posts live resync progress here; `done` also stamps completion. */
export async function saveResyncProgress(
  tenantId: string,
  deviceId: string,
  progress: ResyncProgress
): Promise<boolean> {
  await connectToDatabase();
  const set: Record<string, unknown> = { resyncProgress: progress };
  if (progress.phase === "done") set.resyncCompletedAt = new Date();
  const res = await Device.updateOne(
    { _id: oid(deviceId), orgId: oid(tenantId) },
    { $set: set }
  );
  return res.matchedCount > 0;
}

/** Lightweight status for the dashboard's resync poll. */
export async function getDeviceResyncStatus(
  tenantId: string,
  deviceId: string
): Promise<{
  resyncRequestedAt: string | null;
  resyncProgress: ResyncProgress | null;
  resyncCompletedAt: string | null;
  lastSeenAt: string | null;
} | null> {
  await connectToDatabase();
  const d = await Device.findOne({ _id: oid(deviceId), orgId: oid(tenantId) })
    .select("resyncRequestedAt resyncProgress resyncCompletedAt lastSeenAt")
    .lean();
  if (!d) return null;
  return {
    resyncRequestedAt: d.resyncRequestedAt?.toISOString() ?? null,
    resyncProgress: (d.resyncProgress as ResyncProgress | null) ?? null,
    resyncCompletedAt: d.resyncCompletedAt?.toISOString() ?? null,
    lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
  };
}

/** Read the pending resync request timestamp for a device (connector side). */
export async function getDeviceResyncRequestedAt(
  tenantId: string,
  deviceId: string
): Promise<string | null> {
  await connectToDatabase();
  const device = await Device.findOne({
    _id: oid(deviceId),
    orgId: oid(tenantId),
  })
    .select("resyncRequestedAt")
    .lean();
  return device?.resyncRequestedAt?.toISOString() ?? null;
}

/**
 * Ask a connector to run a Tally diagnostic. Same one-shot handshake as resync: the
 * connector sees a timestamp newer than its ack, runs the probe against Tally, uploads
 * the report, and acks. This exists so a non-technical user can run it from the
 * dashboard rather than a terminal on the Tally PC.
 */
export async function requestDiagnostic(
  tenantId: string,
  deviceId: string
): Promise<boolean> {
  await connectToDatabase();
  const res = await Device.updateOne(
    { _id: oid(deviceId), orgId: oid(tenantId), revokedAt: null },
    // Clear the previous report so the UI shows "running…" rather than stale output.
    { $set: { diagnosticRequestedAt: new Date(), diagnosticReport: null } }
  );
  return res.modifiedCount > 0;
}

/** Read the pending diagnostic request timestamp for a device (connector side). */
export async function getDeviceDiagnosticRequestedAt(
  tenantId: string,
  deviceId: string
): Promise<string | null> {
  await connectToDatabase();
  const device = await Device.findOne({ _id: oid(deviceId), orgId: oid(tenantId) })
    .select("diagnosticRequestedAt")
    .lean();
  return device?.diagnosticRequestedAt?.toISOString() ?? null;
}

/** Store the report the connector produced (connector side). */
export async function saveDiagnosticReport(
  tenantId: string,
  deviceId: string,
  report: string
): Promise<boolean> {
  await connectToDatabase();
  const res = await Device.updateOne(
    { _id: oid(deviceId), orgId: oid(tenantId) },
    { $set: { diagnosticReport: report.slice(0, 20000), diagnosticAt: new Date() } }
  );
  return res.matchedCount > 0;
}

/** Revoke a device — scoped to the org so you can't revoke someone else's. */
export async function revokeDevice(
  tenantId: string,
  deviceId: string
): Promise<boolean> {
  await connectToDatabase();
  const res = await Device.updateOne(
    { _id: oid(deviceId), orgId: oid(tenantId), revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  return res.modifiedCount > 0;
}
