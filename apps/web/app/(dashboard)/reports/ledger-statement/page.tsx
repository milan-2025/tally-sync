import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { ledgerStatement, listLedgerNames } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { BookTable } from "@/components/reports/book-table";
import { FilterSelect } from "@/components/reports/filter-select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function LedgerStatementPage({
  searchParams,
}: {
  searchParams: Promise<{
    ledger?: string;
    page?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  if (!active) {
    return (
      <ReportShell title="Ledger Statement" subtitle="No active company">
        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          No active company found.
        </div>
      </ReportShell>
    );
  }
  
  const ledgerNames = await listLedgerNames(tenant.orgId, active.companyGuid);
  const options = ledgerNames.map((name) => ({ value: name, label: name }));

  const resolvedSearchParams = await searchParams;
  const filterLedger = resolvedSearchParams.ledger;
  const { page } = resolvedSearchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const range = parseDateRange(resolvedSearchParams);
  const scope = await resolveReportScope(tenant.orgId, active.companyGuid, range);
  const subtitle = `${active.companyName}${
    range.filtered ? ` · ${describeRange(range)}` : ""
  }`;

  if (scope.status === "blocked") {
    return (
      <ReportShell title="Ledger Statement" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  const { openingBalance, rows, total, closingBalance } = filterLedger
    ? await ledgerStatement(
        tenant.orgId,
        active.companyGuid,
        filterLedger,
        limit,
        skip,
        scope.period
      )
    : { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  return (
    <ReportShell title="Ledger Statement" subtitle={subtitle}>
      <div className="mb-4 flex items-center justify-end">
        <FilterSelect
          paramName="ledger"
          options={options}
          placeholder="Select a ledger..."
        />
      </div>
      {!filterLedger ? (
        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          Please select a ledger to view its statement.
        </div>
      ) : (
        <div className="space-y-4">
          <BookTable
            openingBalance={openingBalance}
            closingBalance={closingBalance}
            rows={rows}
            emptyLabel={`No transactions found for ${filterLedger}.`}
          />
          <Pagination total={total} pageSize={limit} />
        </div>
      )}
    </ReportShell>
  );
}
