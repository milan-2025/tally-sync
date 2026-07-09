import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { bankBook } from "@/lib/repo/statements";
import { loadGroupClassifier } from "@/lib/repo/groups";
import { Ledger } from "@/lib/models";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { ReportShell } from "@/components/reports/report-shell";
import { BookTable } from "@/components/reports/book-table";
import { FilterSelect } from "@/components/reports/filter-select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function BankBookPage({
  searchParams,
}: {
  searchParams: Promise<{ bank?: string; page?: string }>;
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
  
  await connectToDatabase();
  const classifier = await loadGroupClassifier(tenant.orgId, active.companyGuid);
  const allLedgers = await Ledger.find({ orgId: new mongoose.Types.ObjectId(tenant.orgId), companyGuid: active.companyGuid }).lean();
  const bankLedgers = allLedgers.filter((l) => classifier.natureOf(l.parent) === "bank");
  
  const options = bankLedgers.map(l => ({ value: l.name, label: l.name }));

  const resolvedSearchParams = await searchParams;
  const filterLedger = resolvedSearchParams.bank;
  const { page } = resolvedSearchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const { openingBalance, rows, total, closingBalance } = await bankBook(
    tenant.orgId,
    active.companyGuid,
    filterLedger,
    limit,
    skip
  );

  return (
    <ReportShell
      title="Bank Book"
      subtitle={active.companyName}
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
