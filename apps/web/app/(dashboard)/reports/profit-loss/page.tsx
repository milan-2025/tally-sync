import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { getReportContext } from "@/lib/repo/financial-years";
import { profitAndLoss } from "@/lib/repo/statements";
import { formatCurrency, cn } from "@/lib/utils";
import { ReportShell } from "@/components/reports/report-shell";
import { FyFilter } from "@/components/reports/fy-filter";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Card } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function ProfitLossPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const sp = await searchParams;
  const ctx = active
    ? await getReportContext(tenant.orgId, active.companyGuid, sp.fy)
    : null;
  const d = active && ctx
    ? await profitAndLoss(tenant.orgId, active.companyGuid, ctx.selected)
    : { income: [], expense: [], totalIncome: 0, totalExpense: 0, netProfit: 0 };
  const profit = d.netProfit >= 0;

  return (
    <ReportShell
      title="Profit & Loss"
      subtitle={active ? `${active.companyName}${ctx ? ` · FY ${ctx.selected.label}` : ""}` : "No active company"}
    >
      {ctx && (
        <div className="mb-4 flex justify-end">
          <FyFilter periods={ctx.periods.map((p) => p.label)} current={ctx.selected.label} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <StatementPanel
          title="Expenses"
          rows={d.expense}
          total={d.totalExpense}
          totalLabel="Total expenses"
        />
        <StatementPanel
          title="Income"
          rows={d.income}
          total={d.totalIncome}
          totalLabel="Total income"
        />
      </div>
      <Card
        className={cn(
          "flex flex-row items-center justify-between p-5",
          profit ? "bg-success/5" : "bg-destructive/5"
        )}
      >
        <span className="font-medium">{profit ? "Net Profit" : "Net Loss"}</span>
        <span
          className={cn(
            "text-2xl font-semibold tabular-nums",
            profit ? "text-success" : "text-destructive"
          )}
        >
          {formatCurrency(Math.abs(d.netProfit))}
        </span>
      </Card>
    </ReportShell>
  );
}
