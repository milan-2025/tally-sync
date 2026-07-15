import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { bankBook, listBankLedgerNamesByNature } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { BookTable } from "@/components/reports/book-table";
import { FilterSelect } from "@/components/reports/filter-select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function BankBookPage({
  searchParams,
}: {
  searchParams: Promise<{ bank?: string; page?: string; from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  if (!active) {
    return (
      <ReportShell title="Bank Book" subtitle="No active company">
        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          No active company found.
        </div>
      </ReportShell>
    );
  }
  
  const bankLedgerNames = await listBankLedgerNamesByNature(tenant.orgId, active.companyGuid);
  const options = bankLedgerNames.map((name) => ({ value: name, label: name }));

  const resolvedSearchParams = await searchParams;
  const filterLedger = resolvedSearchParams.bank;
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
      <ReportShell title="Bank Book" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  const { openingBalance, rows, total, closingBalance } = await bankBook(
    tenant.orgId,
    active.companyGuid,
    filterLedger,
    limit,
    skip,
    scope.period
  );

  return (
    <ReportShell
      title="Bank Book"
      subtitle={subtitle}
    >
      <div className="mb-4 flex items-center justify-end">
        <FilterSelect
          paramName="bank"
          options={options}
          placeholder="All Bank Accounts"
        />
      </div>
      <div className="space-y-4">
        <BookTable
          openingBalance={openingBalance}
          closingBalance={closingBalance}
          rows={rows}
          emptyLabel={filterLedger ? `No transactions found for ${filterLedger}.` : "No bank transactions found."}
        />
        <Pagination total={total} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
