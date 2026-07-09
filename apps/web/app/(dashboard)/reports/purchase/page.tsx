import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { voucherReport } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { VoucherReportTable } from "@/components/reports/voucher-report-table";

export const dynamic = "force-dynamic";

export default async function PurchaseReportPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const d = active
    ? await voucherReport(tenant.orgId, active.companyGuid, ["Purchase"])
    : { rows: [], total: 0 };

  return (
    <ReportShell
      title="Purchase Report"
      subtitle={active ? `${active.companyName} · latest 500` : "No active company"}
    >
      <VoucherReportTable rows={d.rows} total={d.total} emptyLabel="No purchases yet." />
    </ReportShell>
  );
}
