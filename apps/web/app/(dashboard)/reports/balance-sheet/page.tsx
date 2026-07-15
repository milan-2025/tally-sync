import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { balanceSheet } from "@/lib/repo/statements";
import { parseDateRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { StatementPanel } from "@/components/reports/statement-panel";

export const dynamic = "force-dynamic";

export default async function BalanceSheetPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const range = parseDateRange(await searchParams);
  const scope = active
    ? await resolveReportScope(tenant.orgId, active.companyGuid, range)
    : null;

  // A balance sheet is an as-at statement → scope.asOf.
  const subtitle = active
    ? `${active.companyName}${range.filtered ? ` · as at ${range.toStr ?? "now"}` : ""}`
    : "No active company";

  if (scope?.status === "blocked") {
    return (
      <ReportShell title="Balance Sheet" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  const d =
    active && scope
      ? await balanceSheet(tenant.orgId, active.companyGuid, scope.asOf)
      : { assets: [], liabilities: [], totalAssets: 0, totalLiabilities: 0, netProfit: 0 };

  return (
    <ReportShell title="Balance Sheet" subtitle={subtitle}>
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
