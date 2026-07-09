import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { listOutstandings } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";
import { OutstandingsView } from "@/components/outstandings/outstandings-view";

export const dynamic = "force-dynamic";

export default async function OutstandingsPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const active = await getActiveCompany(tenant.orgId);
  const [receivablesRes, payablesRes] = active
    ? await Promise.all([
        listOutstandings(tenant.orgId, active.companyGuid, "receivable"),
        listOutstandings(tenant.orgId, active.companyGuid, "payable"),
      ])
    : [{ data: [], total: 0, totalAmount: 0 }, { data: [], total: 0, totalAmount: 0 }];

  const receivables = receivablesRes.data;
  const payables = payablesRes.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Outstandings</h1>
        <p className="text-sm text-muted-foreground">
          Receivables you&apos;re owed and payables you owe.
        </p>
      </div>
      <OutstandingsView receivables={receivables} payables={payables} />
    </div>
  );
}
