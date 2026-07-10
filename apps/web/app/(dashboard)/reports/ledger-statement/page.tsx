import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { ledgerStatement, listLedgerNames } from "@/lib/repo/statements";
import { getReportContext } from "@/lib/repo/financial-years";
import { ReportShell } from "@/components/reports/report-shell";
import { BookTable } from "@/components/reports/book-table";
import { FilterSelect } from "@/components/reports/filter-select";
import { FyFilter } from "@/components/reports/fy-filter";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function LedgerStatementPage({
  searchParams,
}: {
  searchParams: Promise<{ ledger?: string; page?: string; fy?: string }>;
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
  const { page, fy } = resolvedSearchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const ctx = await getReportContext(tenant.orgId, active.companyGuid, fy);
  const { openingBalance, rows, total, closingBalance } = filterLedger
    ? await ledgerStatement(tenant.orgId, active.companyGuid, filterLedger, ctx.selected, limit, skip)
    : { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  return (
    <ReportShell
      title="Ledger Statement"
      subtitle={`${active.companyName} · FY ${ctx.selected.label}`}
    >
      <div className="mb-4 flex items-center justify-end gap-2">
        <FilterSelect
          paramName="ledger"
          options={options}
          placeholder="Select a ledger..."
        />
        <FyFilter periods={ctx.periods.map((p) => p.label)} current={ctx.selected.label} />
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
