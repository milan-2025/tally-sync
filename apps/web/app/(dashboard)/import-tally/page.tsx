import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { ImportTabs } from "./import-tabs";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function ImportTallyPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "manage")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import Company Data</h1>
        <p className="text-sm text-muted-foreground">
          One-time onboarding — bring your existing Tally company in. Connect to
          Tally directly with the Import Helper, or upload an XML export.
        </p>
      </div>

      {active ? (
        <ImportTabs companyName={active.companyName} />
      ) : (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">
            Create a company to import into first.
          </p>
          <Button asChild>
            <Link href="/companies">Create a company</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
