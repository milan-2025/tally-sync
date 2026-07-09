import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { listOutstandings } from "@/lib/repo/reports";
import { ReportShell } from "@/components/reports/report-shell";
import { StatementPanel } from "@/components/reports/statement-panel";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function OutstandingReportPage({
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

  const [receivables, payables] = active
    ? await Promise.all([
        listOutstandings(tenant.orgId, active.companyGuid, "receivable", limit, skip),
        listOutstandings(tenant.orgId, active.companyGuid, "payable", limit, skip),
      ])
    : [{ data: [], total: 0, totalAmount: 0 }, { data: [], total: 0, totalAmount: 0 }];

  const recvRows = receivables.data.map((r) => ({
    name: r.name,
    parent: r.parent,
    amount: r.amount,
  }));
  const payRows = payables.data.map((r) => ({
    name: r.name,
    parent: r.parent,
    amount: Math.abs(r.amount),
  }));

  const maxTotal = Math.max(receivables.total, payables.total);

  return (
    <ReportShell
      title="Outstanding Report"
      subtitle={active ? active.companyName : "No active company"}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col h-full">
          <StatementPanel
            title="Receivables — customers owe you"
            rows={recvRows}
            total={receivables.totalAmount}
            totalLabel="Total receivable"
            className="flex-1"
          />
        </div>
        <div className="flex flex-col h-full">
          <StatementPanel
            title="Payables — you owe vendors"
            rows={payRows}
            total={Math.abs(payables.totalAmount)}
            totalLabel="Total payable"
            className="flex-1"
          />
        </div>
      </div>
      <div className="mt-4">
        <Pagination total={maxTotal} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
