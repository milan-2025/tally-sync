import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { AuditLog } from "@/lib/models";
import type { SessionTenant } from "@/lib/tenant";

/** Append-only audit trail of writes and admin actions. */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

/** Record an action. Never throws — auditing must not break the action. */
export async function writeAudit(
  tenant: Pick<SessionTenant, "orgId" | "userId" | "email">,
  action: string,
  detail: string
): Promise<void> {
  try {
    await connectToDatabase();
    await AuditLog.create({
      orgId: oid(tenant.orgId),
      userId: tenant.userId ? oid(tenant.userId) : null,
      userEmail: tenant.email ?? "",
      action,
      detail,
    });
  } catch {
    /* best effort */
  }
}

export interface AuditView {
  id: string;
  userEmail: string;
  action: string;
  detail: string;
  createdAt: string;
}

export async function listAudit(
  tenantId: string,
  limit = 100
): Promise<AuditView[]> {
  await connectToDatabase();
  const docs = await AuditLog.find({ orgId: oid(tenantId) })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    userEmail: d.userEmail,
    action: d.action,
    detail: d.detail,
    createdAt: d.createdAt.toISOString(),
  }));
}
