import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { listRecentCommands } from "@/lib/repo/commands";
import { MasterForm } from "@/components/masters/master-form";

export const dynamic = "force-dynamic";

export default async function MastersPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const active = await getActiveCompany(tenant.orgId);
  const recent = active
    ? await listRecentCommands(tenant.orgId, active.companyGuid, "ledger.create")
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Masters</h1>
        <p className="text-sm text-muted-foreground">
          Create customers, suppliers, banks, expense heads and ledgers — they’re
          created in Tally through the connector.
        </p>
      </div>
      <MasterForm
        companyGuid={active?.companyGuid ?? null}
        companyName={active?.companyName ?? null}
        recentCommands={recent}
      />
    </div>
  );
}
