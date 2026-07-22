import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { voucherReport } from "@/lib/repo/statements";
import { purchaseVoucherMatch } from "@/lib/repo/postings";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { VoucherReportTable } from "@/components/reports/voucher-report-table";
import { Pagination } from "@/components/pagination";
import { SearchInput } from "@/components/search-input";

export const dynamic = "force-dynamic";

export default async function PurchaseReportPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; from?: string; to?: string; q?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);

  const sp = await searchParams;
  const currentPage = Number(sp.page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const range = parseDateRange(sp);
  const scope = active
    ? await resolveReportScope(tenant.orgId, active.companyGuid, range)
    : null;
  const subtitle = active
    ? `${active.companyName}${range.filtered ? ` · ${describeRange(range)}` : ""}`
    : "No active company";

  if (scope?.status === "blocked") {
    return (
      <ReportShell title="Purchase Report" subtitle={subtitle}>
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
      ? await voucherReport(
          tenant.orgId,
          active.companyGuid,
          purchaseVoucherMatch(),
          limit,
          skip,
          scope.period,
          sp.q
        )
      : { rows: [], total: 0, totalAmount: 0 };

  return (
    <ReportShell
      title="Purchase Report"
      subtitle={subtitle}
    >
      <div className="space-y-4">
        <SearchInput placeholder="Search party or bill no…" />
        <VoucherReportTable
          rows={d.rows}
          total={d.totalAmount}
          emptyLabel={sp.q ? "No purchases match your search." : "No purchases yet."}
        />
        <Pagination total={d.total} pageSize={limit} />
      </div>
    </ReportShell>
  );
}
