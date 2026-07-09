import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { expenseReport } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { StatementPanel } from "@/components/reports/statement-panel";

export const dynamic = "force-dynamic";

export default async function ExpenseReportPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const d = active
    ? await expenseReport(tenant.orgId, active.companyGuid)
    : { rows: [], total: 0 };

  return (
    <ReportShell
      title="Expense Report"
      subtitle={active ? active.companyName : "No active company"}
    >
      <StatementPanel
        title="Expenses by head"
        rows={d.rows}
        total={d.total}
        totalLabel="Total expenses"
      />
    </ReportShell>
  );
}
