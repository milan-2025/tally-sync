import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { bankBook, listBankLedgerNamesByNature } from "@/lib/repo/statements";
import { getReportContext } from "@/lib/repo/financial-years";
import { ReportShell } from "@/components/reports/report-shell";
import { BookTable } from "@/components/reports/book-table";
import { FilterSelect } from "@/components/reports/filter-select";
import { FyFilter } from "@/components/reports/fy-filter";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function BankBookPage({
  searchParams,
}: {
  searchParams: Promise<{ bank?: string; page?: string; fy?: string }>;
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
  const { page, fy } = resolvedSearchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const ctx = await getReportContext(tenant.orgId, active.companyGuid, fy);
  const { openingBalance, rows, total, closingBalance } = await bankBook(
    tenant.orgId,
    active.companyGuid,
    filterLedger,
    ctx.selected,
    limit,
    skip
  );

  return (
    <ReportShell
      title="Bank Book"
      subtitle={`${active.companyName} · FY ${ctx.selected.label}`}
    >
      <div className="mb-4 flex items-center justify-end gap-2">
        <FilterSelect
          paramName="bank"
          options={options}
          placeholder="All Bank Accounts"
        />
        <FyFilter periods={ctx.periods.map((p) => p.label)} current={ctx.selected.label} />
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
