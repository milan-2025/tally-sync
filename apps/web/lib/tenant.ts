import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { can, type Capability } from "@/lib/permissions";

/**
 * Tenant resolution — the single source of truth for "which org is this".
 *
 * `orgId` is NEVER read from a request body. It is derived here from the Auth.js
 * session. (The standalone app has no connector/device-token path.)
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
