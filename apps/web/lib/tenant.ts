import crypto from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { Device } from "@/lib/models";
import { can, type Capability } from "@/lib/permissions";

/**
 * Tenant resolution — the single source of truth for "which org is this".
 *
 * Rule 2 from the build guide: `orgId` is NEVER read from a request body. It is
 * derived here, either from the Auth.js session (dashboard) or from the hashed
 * device token (connector).
 */

export interface SessionTenant {
  orgId: string;
  userId: string;
  role: string;
  email: string;
  name: string;
}

/** Resolve the org for a dashboard request, or null if not signed in. */
export async function getSessionTenant(): Promise<SessionTenant | null> {
  const session = await auth();
  if (!session?.user?.orgId) return null;
  return {
    orgId: session.user.orgId,
    userId: session.user.id,
    role: session.user.role ?? "member",
    email: session.user.email ?? "",
    name: session.user.name ?? "",
  };
}

/**
 * Guard for API routes: resolves the session and checks a capability. Returns
 * `{ tenant }` on success, or `{ error }` (a 401/403 response) to return early.
 */
export async function requireCapability(
  cap: Capability
): Promise<{ tenant: SessionTenant; error?: never } | { error: NextResponse; tenant?: never }> {
  const tenant = await getSessionTenant();
  if (!tenant) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!can(tenant.role, cap)) {
    return {
      error: NextResponse.json(
        { error: "You don't have permission to do this." },
        { status: 403 }
      ),
    };
  }
  return { tenant };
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
