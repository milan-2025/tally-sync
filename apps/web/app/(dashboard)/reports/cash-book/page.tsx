import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { cashBook } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { BookTable } from "@/components/reports/book-table";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function CashBookPage({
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
      <ReportShell title="Cash Book" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  // Filtered: opening rolls forward to the period start (see ledgerSetBook).
  const { openingBalance, rows, total, closingBalance } =
    active && scope
      ? await cashBook(tenant.orgId, active.companyGuid, limit, skip, scope.period)
      : { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  return (
    <ReportShell
      title="Cash Book"
      subtitle={subtitle}
    >
      <div className="space-y-4">
        <BookTable
          openingBalance={openingBalance}
          closingBalance={closingBalance}
          rows={rows}
          emptyLabel="No cash transactions found."
        />
        <Pagination total={total} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
