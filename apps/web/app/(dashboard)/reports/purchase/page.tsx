import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { voucherReport } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { VoucherReportTable } from "@/components/reports/voucher-report-table";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function PurchaseReportPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  const { page } = await searchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const d = active
    ? await voucherReport(tenant.orgId, active.companyGuid, ["Purchase"], limit, skip)
    : { rows: [], total: 0, totalAmount: 0 };

  return (
    <ReportShell
      title="Purchase Report"
      subtitle={active ? active.companyName : "No active company"}
    >
      <div className="space-y-4">
        <VoucherReportTable rows={d.rows} total={d.totalAmount} emptyLabel="No purchases yet." />
        <Pagination total={d.total} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
