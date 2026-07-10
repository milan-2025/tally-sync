import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { getReconcileView } from "@/lib/repo/banking";
import { ReconcileClient } from "./reconcile-client";

export const metadata = {
  title: "Bank Reconciliation",
};

export default async function ReconcilePage({
  searchParams,
}: {
  searchParams: Promise<{ ledger?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const params = await searchParams;
  const ledger = params.ledger;
  if (!ledger) redirect("/banking");

  const company = await getActiveCompany(tenant.orgId);
  if (!company) redirect("/banking");

  const { statementRows, vouchers: unreconciledVouchers } = await getReconcileView(
    tenant.orgId,
    company.companyGuid,
    ledger
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Reconcile: {ledger}</h1>
        <p className="text-muted-foreground">Match bank statement transactions to your Tally vouchers.</p>
      </div>

      <ReconcileClient
        ledger={ledger}
        statementRows={statementRows}
        vouchers={unreconciledVouchers}
      />
    </div>
  );
}
