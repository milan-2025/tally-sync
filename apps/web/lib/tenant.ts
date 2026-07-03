import crypto from "crypto";
import { auth } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { Device } from "@/lib/models";

/**
 * Tenant resolution — the single source of truth for "which org is this".
 *
 * Rule 2 from the build guide: `orgId` is NEVER read from a request body. It is
 * derived here, either from the Auth.js session (dashboard) or from the hashed
 * device token (connector).
 */

/** Resolve the org for a dashboard request, or null if not signed in. */
export async function getSessionTenant(): Promise<{
  orgId: string;
  userId: string;
} | null> {
  const session = await auth();
  if (!session?.user?.orgId) return null;
  return { orgId: session.user.orgId, userId: session.user.id };
}

/** Hash a raw device/ingest token the same way it's stored. */
export function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/**
 * Resolve the org for a connector request from its Bearer token.
 *
 * Phase 1: a single static dev token (INGEST_DEV_TOKEN) mapped to the seeded
 * dev org via a `devices` document whose hash matches. This is the same lookup
 * Phase 2 will use for real per-device tokens — no code change needed there.
 */
export async function getDeviceTenant(
  authorizationHeader: string | null
): Promise<{ orgId: string; deviceId: string } | null> {
  if (!authorizationHeader?.startsWith("Bearer ")) return null;
  const raw = authorizationHeader.slice("Bearer ".length).trim();
  if (!raw) return null;

  await connectToDatabase();
  const device = await Device.findOne({
    deviceTokenHash: hashToken(raw),
    revokedAt: null,
  });
  if (!device) return null;

  device.lastSeenAt = new Date();
  await device.save();

  return { orgId: device.orgId.toString(), deviceId: device._id.toString() };
}
