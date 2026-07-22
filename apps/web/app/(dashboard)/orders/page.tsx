import { redirect } from "next/navigation";
import { ClipboardList, FileCheck2, FileClock, IndianRupee } from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { salesOrderReport } from "@/lib/repo/orders";
import { openReminderMap, type ReminderView } from "@/lib/repo/reminders";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { formatCurrency } from "@/lib/utils";
import { StatCard } from "@/components/stat-card";
import { OrdersView } from "@/components/orders/orders-view";
import { EmptyState } from "@/components/empty-state";

export const dynamic = "force-dynamic";

/**
 * Sales Orders billing tracker: which orders has the accountant billed in Tally,
 * which still need a bill, plus follow-up reminders on orders and parties.
 *
 * No reconciliation gate here — this is a voucher LISTING (orders and the bills
 * linked to them), not a derived balance.
 */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);

  if (!active) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight">Sales Orders</h1>
        <EmptyState
          icon={ClipboardList}
          title="No active company"
          description="Connect a company to start tracking sales-order billing."
        />
      </div>
    );
  }

  const sp = await searchParams;
  const range = parseDateRange(sp);
  const period =
    range.filtered && (range.from || range.to)
      ? {
          start: range.from ?? new Date(0),
          end: range.to ?? new Date(),
        }
      : undefined;

  const [report, reminderMap] = await Promise.all([
    salesOrderReport(tenant.orgId, active.companyGuid, period),
    openReminderMap(tenant.orgId, active.companyGuid),
  ]);

  // Maps don't cross the server→client boundary; hand over a plain object.
  const reminders: Record<string, ReminderView> = {};
  for (const [k, v] of reminderMap) reminders[k] = v;

  const subtitle = `${active.companyName}${
    range.filtered ? ` · ${describeRange(range)}` : ""
  }`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Sales Orders</h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Sales orders"
          value={String(report.totals.orders)}
          icon={ClipboardList}
        />
        <StatCard
          label="Bill created"
          value={String(report.totals.billed)}
          icon={FileCheck2}
          tone="positive"
        />
        <StatCard
          label="Bill not created"
          value={String(report.totals.unbilled + report.totals.partial)}
          icon={FileClock}
          tone={report.totals.unbilled + report.totals.partial > 0 ? "negative" : "default"}
          hint={
            report.totals.partial > 0
              ? `${report.totals.partial} partially billed`
              : undefined
          }
        />
        <StatCard
          label="Amount pending"
          value={formatCurrency(report.totals.pendingAmount)}
          icon={IndianRupee}
          tone={report.totals.pendingAmount > 0 ? "negative" : "default"}
        />
      </div>

      <OrdersView
        companyGuid={active.companyGuid}
        orders={report.orders}
        parties={report.parties}
        reminders={reminders}
      />
    </div>
  );
}
