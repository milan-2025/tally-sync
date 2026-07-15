import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { profitAndLoss } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { formatCurrency, cn } from "@/lib/utils";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Card } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function ProfitLossPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const range = parseDateRange(await searchParams);
  const scope = active
    ? await resolveReportScope(tenant.orgId, active.companyGuid, range)
    : null;

  // P&L is a flow → scope.period (movement within the range), not a balance.
  const subtitle = active
    ? `${active.companyName}${range.filtered ? ` · ${describeRange(range)}` : ""}`
    : "No active company";

  if (scope?.status === "blocked") {
    return (
      <ReportShell title="Profit & Loss" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  const d =
    active && scope
      ? await profitAndLoss(tenant.orgId, active.companyGuid, scope.period)
      : { income: [], expense: [], totalIncome: 0, totalExpense: 0, netProfit: 0 };
  const profit = d.netProfit >= 0;

  return (
    <ReportShell title="Profit & Loss" subtitle={subtitle}>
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
