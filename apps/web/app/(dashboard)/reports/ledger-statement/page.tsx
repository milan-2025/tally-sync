import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { ledgerStatement } from "@/lib/repo/statements";
import { Ledger } from "@/lib/models";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { ReportShell } from "@/components/reports/report-shell";
import { BookTable } from "@/components/reports/book-table";
import { FilterSelect } from "@/components/reports/filter-select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function LedgerStatementPage({
  searchParams,
}: {
  searchParams: Promise<{ ledger?: string; page?: string }>;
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
  
  await connectToDatabase();
  const allLedgers = await Ledger.find({ orgId: new mongoose.Types.ObjectId(tenant.orgId), companyGuid: active.companyGuid })
    .select("name")
    .sort({ name: 1 })
    .lean();
  
  const options = allLedgers.map(l => ({ value: l.name, label: l.name }));

  const resolvedSearchParams = await searchParams;
  const filterLedger = resolvedSearchParams.ledger;
  const { page } = resolvedSearchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const { openingBalance, rows, total, closingBalance } = filterLedger 
    ? await ledgerStatement(tenant.orgId, active.companyGuid, filterLedger, limit, skip)
    : { openingBalance: 0, rows: [], total: 0, closingBalance: 0 };

  return (
    <ReportShell
      title="Ledger Statement"
      subtitle={active.companyName}
    >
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
