import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { getReportContext } from "@/lib/repo/financial-years";
import { cashBook } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { FyFilter } from "@/components/reports/fy-filter";
import { BookTable } from "@/components/reports/book-table";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function CashBookPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; fy?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);

  const { page, fy } = await searchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const ctx = active
    ? await getReportContext(tenant.orgId, active.companyGuid, fy)
    : null;
  const { openingBalance, rows, total, closingBalance } = active && ctx
    ? await cashBook(tenant.orgId, active.companyGuid, ctx.selected, limit, skip)
    : { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  return (
    <ReportShell
      title="Cash Book"
      subtitle={active ? `${active.companyName}${ctx ? ` · FY ${ctx.selected.label}` : ""}` : "No active company"}
    >
      {ctx && (
        <div className="mb-4 flex justify-end">
          <FyFilter periods={ctx.periods.map((p) => p.label)} current={ctx.selected.label} />
        </div>
      )}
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
