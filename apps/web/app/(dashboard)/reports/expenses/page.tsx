import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { expenseReport } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function ExpenseReportPage({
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
    ? await expenseReport(tenant.orgId, active.companyGuid, limit, skip)
    : { rows: [], total: 0, totalAmount: 0 };

  return (
    <ReportShell
      title="Expense Report"
      subtitle={active ? active.companyName : "No active company"}
    >
      <div className="space-y-4">
        <StatementPanel
          title="Expenses by head"
          rows={d.rows}
          total={d.totalAmount}
          totalLabel="Total expenses"
        />
        <Pagination total={d.total} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
