import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { listBankLedgerNames } from "@/lib/repo/banking";
import { ImportForm } from "./import-form";

export const metadata = {
  title: "Import Bank Statement",
};

export default async function ImportBankStatementPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const company = await getActiveCompany(tenant.orgId);
  if (!company) {
    redirect("/banking");
  }

  const bankLedgers = await listBankLedgerNames(tenant.orgId, company.companyGuid);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Import Statement</h1>
        <p className="text-muted-foreground">Upload CSV or Excel statements from your bank.</p>
      </div>

      <ImportForm bankLedgers={bankLedgers} />
    </div>
  );
}
