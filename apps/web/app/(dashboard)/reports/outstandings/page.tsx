import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { listOutstandings } from "@/lib/repo/reports";
import { parseDateRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function OutstandingReportPage({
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
    ? `${active.companyName}${range.filtered ? ` · as at ${range.toStr ?? "now"}` : ""}`
    : "No active company";

  if (scope?.status === "blocked") {
    return (
      <ReportShell title="Outstandings" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  // Outstandings are balances → as at the range end.
  const [receivables, payables] =
    active && scope
      ? await Promise.all([
          listOutstandings(
            tenant.orgId,
            active.companyGuid,
            "receivable",
            limit,
            skip,
            scope.asOf
          ),
          listOutstandings(
            tenant.orgId,
            active.companyGuid,
            "payable",
            limit,
            skip,
            scope.asOf
          ),
        ])
      : [
          { data: [], total: 0, totalAmount: 0 },
          { data: [], total: 0, totalAmount: 0 },
        ];

  const recvRows = receivables.data.map((r) => ({
    name: r.name,
    parent: r.parent,
    amount: r.amount,
  }));
  const payRows = payables.data.map((r) => ({
    name: r.name,
    parent: r.parent,
    amount: Math.abs(r.amount),
  }));

  const maxTotal = Math.max(receivables.total, payables.total);

  return (
    <ReportShell
      title="Outstanding Report"
      subtitle={subtitle}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col h-full">
          <StatementPanel
            title="Receivables — customers owe you"
            rows={recvRows}
            total={receivables.totalAmount}
            totalLabel="Total receivable"
            className="flex-1"
          />
        </div>
        <div className="flex flex-col h-full">
          <StatementPanel
            title="Payables — you owe vendors"
            rows={payRows}
            total={Math.abs(payables.totalAmount)}
            totalLabel="Total payable"
            className="flex-1"
          />
        </div>
      </div>
      <div className="mt-4">
        <Pagination total={maxTotal} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
