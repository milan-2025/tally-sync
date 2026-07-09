import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { listOutstandings } from "@/lib/repo/reports";
import { ReportShell } from "@/components/reports/report-shell";
import { StatementPanel } from "@/components/reports/statement-panel";

export const dynamic = "force-dynamic";

export default async function OutstandingReportPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const [receivables, payables] = active
    ? await Promise.all([
        listOutstandings(tenant.orgId, active.companyGuid, "receivable"),
        listOutstandings(tenant.orgId, active.companyGuid, "payable"),
      ])
    : [[], []];

  const recvRows = receivables.map((r) => ({
    name: r.name,
    parent: r.parent,
    amount: r.amount,
  }));
  const payRows = payables.map((r) => ({
    name: r.name,
    parent: r.parent,
    amount: Math.abs(r.amount),
  }));

  return (
    <ReportShell
      title="Outstanding Report"
      subtitle={active ? active.companyName : "No active company"}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <StatementPanel
          title="Receivables — customers owe you"
          rows={recvRows}
          total={recvRows.reduce((s, r) => s + r.amount, 0)}
          totalLabel="Total receivable"
        />
        <StatementPanel
          title="Payables — you owe vendors"
          rows={payRows}
          total={payRows.reduce((s, r) => s + r.amount, 0)}
          totalLabel="Total payable"
        />
      </div>
    </ReportShell>
  );
}
