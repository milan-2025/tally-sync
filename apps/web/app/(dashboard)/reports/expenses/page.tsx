import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { getReportContext } from "@/lib/repo/financial-years";
import { expenseReport } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { FyFilter } from "@/components/reports/fy-filter";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function ExpenseReportPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; fy?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);

  const { page, fy } = await searchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const ctx = active
    ? await getReportContext(tenant.orgId, active.companyGuid, fy)
    : null;
  const d = active && ctx
    ? await expenseReport(tenant.orgId, active.companyGuid, ctx.selected, limit, skip)
    : { rows: [], total: 0, totalAmount: 0 };

  return (
    <ReportShell
      title="Expense Report"
      subtitle={active ? `${active.companyName}${ctx ? ` · FY ${ctx.selected.label}` : ""}` : "No active company"}
    >
      {ctx && (
        <div className="mb-4 flex justify-end">
          <FyFilter periods={ctx.periods.map((p) => p.label)} current={ctx.selected.label} />
        </div>
      )}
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
