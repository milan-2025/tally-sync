/**
 * Role-based capabilities. Pure (no server imports) so it's usable in client
 * components for UX and on the server for enforcement.
 *
 * Roles: owner (full), manager (post + connectors), staff (post), viewer (read).
 * "member" is the legacy role for pre-existing users — treated as staff.
 */

export type Capability = "view" | "post" | "manage" | "admin";

const MATRIX: Record<Capability, string[]> = {
  // read dashboards/ledgers/outstandings
  view: ["owner", "manager", "staff", "member", "viewer"],
  // create vouchers / purchase / sales / masters, switch company
  post: ["owner", "manager", "staff", "member"],
  // connectors: pairing, revoke, resync, view audit
  manage: ["owner", "manager"],
  // team/user management
  admin: ["owner"],
};

export function can(role: string | null | undefined, cap: Capability): boolean {
  return MATRIX[cap].includes(role ?? "viewer");
}

/** Roles an owner can assign to teammates (owner itself isn't assignable here). */
export const ASSIGNABLE_ROLES = ["manager", "staff", "viewer"] as const;

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  staff: "Staff",
  member: "Staff",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  manager: "Post entries + manage connectors",
  staff: "Post entries (vouchers, sales, purchase, masters)",
  viewer: "Read-only — dashboards and reports",
};
