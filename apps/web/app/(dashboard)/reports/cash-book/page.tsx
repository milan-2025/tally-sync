import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { cashBook } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { BookTable } from "@/components/reports/book-table";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function CashBookPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  const { page } = await searchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const { openingBalance, rows, total, closingBalance } = active
    ? await cashBook(tenant.orgId, active.companyGuid, limit, skip)
    : { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  return (
    <ReportShell
      title="Cash Book"
      subtitle={active ? active.companyName : "No active company"}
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
