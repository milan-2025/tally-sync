import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { cashBook } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { BookTable } from "@/components/reports/book-table";

export const dynamic = "force-dynamic";

export default async function CashBookPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  const { openingBalance, rows, closingBalance } = active
    ? await cashBook(tenant.orgId, active.companyGuid)
    : { openingBalance: 0, rows: [], closingBalance: 0 };

  return (
    <ReportShell
      title="Cash Book"
      subtitle={active ? active.companyName : "No active company"}
    >
      <BookTable
        openingBalance={openingBalance}
        closingBalance={closingBalance}
        rows={rows}
        emptyLabel="No cash transactions found."
      />
    </ReportShell>
  );
}
