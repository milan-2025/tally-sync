import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Device } from "@/lib/models";

/** Tenant-scoped device management for the Connectors settings page. */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface DeviceView {
  id: string;
  label: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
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
    createdAt: d.createdAt.toISOString(),
  }));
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
