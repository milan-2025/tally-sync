import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { expenseReport } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function ExpenseReportPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);

  const sp = await searchParams;
  const currentPage = Number(sp.page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const range = parseDateRange(sp);
  const scope = active
    ? await resolveReportScope(tenant.orgId, active.companyGuid, range)
    : null;
  const subtitle = active
    ? `${active.companyName}${range.filtered ? ` · ${describeRange(range)}` : ""}`
    : "No active company";

  if (scope?.status === "blocked") {
    return (
      <ReportShell title="Expense Report" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  // Expenses are a flow → period movement.
  const d =
    active && scope
      ? await expenseReport(
          tenant.orgId,
          active.companyGuid,
          limit,
          skip,
          scope.period
        )
      : { rows: [], total: 0, totalAmount: 0 };

  return (
    <ReportShell
      title="Expense Report"
      subtitle={subtitle}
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
