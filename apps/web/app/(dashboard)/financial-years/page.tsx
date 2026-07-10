import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { listFinancialYears } from "@/lib/repo/financial-years";
import { FyManager } from "@/components/financial-years/fy-manager";

export const dynamic = "force-dynamic";

export default async function FinancialYearsPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "manage")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);
  const years = active
    ? await listFinancialYears(tenant.orgId, active.companyGuid)
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Financial Years</h1>
        <p className="text-sm text-muted-foreground">
          {active ? active.companyName : "No active company"}
        </p>
      </div>
      {active ? (
        <FyManager years={years} />
      ) : (
        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          Create or select a company first.
        </div>
      )}
    </div>
  );
}
