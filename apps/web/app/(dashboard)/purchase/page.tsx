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
import { PurchaseForm } from "@/components/purchase/purchase-form";

export const dynamic = "force-dynamic";

const PURCHASE_KINDS = ["Purchase", "Debit Note"];

export default async function PurchasePage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "post")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);
  const [ledgersRes, suppliers, vendorOutstandingRes, recent] = active
    ? await Promise.all([
        listLedgers(tenant.orgId, active.companyGuid),
        listPartyNames(tenant.orgId, active.companyGuid, "payable"),
        listOutstandings(tenant.orgId, active.companyGuid, "payable"),
        listRecentVouchers(tenant.orgId, active.companyGuid, PURCHASE_KINDS),
      ])
    : [{ data: [], total: 0 }, [], { data: [], total: 0, totalAmount: 0 }, []];

  const ledgers = ledgersRes.data;
  const vendorOutstanding = vendorOutstandingRes.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Purchase</h1>
        <p className="text-sm text-muted-foreground">
          Record purchase invoices and returns against suppliers — they post
          directly to your books.
        </p>
      </div>
      <PurchaseForm
        companyGuid={active?.companyGuid ?? null}
        companyName={active?.companyName ?? null}
        suppliers={suppliers}
        ledgerNames={ledgers.map((l) => l.name)}
        ledgers={ledgers}
        vendorOutstanding={vendorOutstanding}
        recentVouchers={recent}
      />
    </div>
  );
}
