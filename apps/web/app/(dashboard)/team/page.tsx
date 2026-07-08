import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { listTeam } from "@/lib/repo/team";
import { TeamClient } from "@/components/team/team-client";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "admin")) redirect("/dashboard");

  const members = await listTeam(tenant.orgId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Team</h1>
        <p className="text-sm text-muted-foreground">
          Add teammates and control who can post entries versus only view reports.
        </p>
      </div>
      <TeamClient members={members} currentUserId={tenant.userId} />
    </div>
  );
}
