import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { getDayBook } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { ReportShell } from "@/components/reports/report-shell";
import { DayBookView } from "@/components/reports/day-book-view";

export const dynamic = "force-dynamic";

export default async function DayBookPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);

  const sp = await searchParams;
  const range = parseDateRange(sp);
  const subtitle = active
    ? `${active.companyName}${range.filtered ? ` · ${describeRange(range)}` : ""}`
    : "No active company";

  const { days, voucherCount, excludedCount } = active
    ? await getDayBook(tenant.orgId, active.companyGuid, {
        start: range.from,
        end: range.to,
      })
    : { days: [], voucherCount: 0, excludedCount: 0 };

  return (
    <ReportShell title="Day Book" subtitle={subtitle}>
      <DayBookView
        days={days}
        voucherCount={voucherCount}
        excludedCount={excludedCount}
        filtered={range.filtered}
      />
    </ReportShell>
  );
}
