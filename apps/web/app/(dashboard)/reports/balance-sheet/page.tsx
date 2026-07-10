import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { getReportContext } from "@/lib/repo/financial-years";
import { balanceSheet } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { FyFilter } from "@/components/reports/fy-filter";
import { StatementPanel } from "@/components/reports/statement-panel";

export const dynamic = "force-dynamic";

export default async function BalanceSheetPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const sp = await searchParams;
  const ctx = active
    ? await getReportContext(tenant.orgId, active.companyGuid, sp.fy)
    : null;
  const d = active && ctx
    ? await balanceSheet(tenant.orgId, active.companyGuid, ctx.selected.end)
    : { assets: [], liabilities: [], totalAssets: 0, totalLiabilities: 0, netProfit: 0 };

  return (
    <ReportShell
      title="Balance Sheet"
      subtitle={active ? `${active.companyName}${ctx ? ` · as at ${ctx.selected.end.toISOString().slice(0, 10)}` : ""}` : "No active company"}
    >
      {ctx && (
        <div className="mb-4 flex justify-end">
          <FyFilter periods={ctx.periods.map((p) => p.label)} current={ctx.selected.label} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <StatementPanel
          title="Liabilities"
          rows={d.liabilities}
          total={d.totalLiabilities + d.netProfit}
          totalLabel="Total"
          extra={{
            label: d.netProfit >= 0 ? "Profit (to capital)" : "Loss (from capital)",
            amount: d.netProfit,
          }}
        />
        <StatementPanel
          title="Assets"
          rows={d.assets}
          total={d.totalAssets}
          totalLabel="Total"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Net profit/loss is carried to capital so the two sides balance. Grouping
        uses each ledger&apos;s nature from the synced Tally group hierarchy.
      </p>
    </ReportShell>
  );
}
