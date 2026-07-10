import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { listCompanies } from "@/lib/repo/companies";
import { CompanyCreateForm } from "@/components/companies/company-create-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

export default async function CompaniesPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "manage")) redirect("/dashboard");

  const companies = await listCompanies(tenant.orgId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Companies</h1>
        <p className="text-sm text-muted-foreground">
          Create and manage your books. Switch the active company from the sidebar.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="text-base">Your companies</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 p-3">
            {companies.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                No companies yet — create your first one.
              </p>
            ) : (
              companies.map((c) => (
                <div
                  key={c.companyGuid}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                >
                  <span className="truncate text-sm font-medium">{c.companyName}</span>
                  {c.isActive && <Badge variant="success">Active</Badge>}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <CompanyCreateForm />
      </div>
    </div>
  );
}
