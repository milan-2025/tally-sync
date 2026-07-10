import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import {
  listLedgers,
  listPartyNames,
  listOutstandings,
  listRecentVouchers,
} from "@/lib/repo/reports";
import { SalesForm } from "@/components/sales/sales-form";

export const dynamic = "force-dynamic";

const SALES_KINDS = ["Sales", "Credit Note"];

export default async function SalesPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "post")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);
  const [ledgersRes, customers, customerOutstandingRes, recent] = active
    ? await Promise.all([
        listLedgers(tenant.orgId, active.companyGuid),
        listPartyNames(tenant.orgId, active.companyGuid, "receivable"),
        listOutstandings(tenant.orgId, active.companyGuid, "receivable"),
        listRecentVouchers(tenant.orgId, active.companyGuid, SALES_KINDS),
      ])
    : [{ data: [], total: 0 }, [], { data: [], total: 0, totalAmount: 0 }, []];

  const ledgers = ledgersRes.data;
  const customerOutstanding = customerOutstandingRes.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Sales</h1>
        <p className="text-sm text-muted-foreground">
          Record sales invoices and returns against customers — they post
          directly to your books.
        </p>
      </div>
      <SalesForm
        companyGuid={active?.companyGuid ?? null}
        companyName={active?.companyName ?? null}
        customers={customers}
        ledgerNames={ledgers.map((l) => l.name)}
        ledgers={ledgers}
        customerOutstanding={customerOutstanding}
        recentVouchers={recent}
      />
    </div>
  );
}
