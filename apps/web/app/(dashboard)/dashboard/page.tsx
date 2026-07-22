import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Wallet,
  Landmark,
  ArrowDownLeft,
  ArrowUpRight,
  ShoppingCart,
  Package,
  Receipt,
  TrendingUp,
  TrendingDown,
  RefreshCw,
  Inbox,
} from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { getOverview } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";
import { formatCurrency, formatRelativeTime } from "@/lib/utils";
import { StatCard } from "@/components/stat-card";
import { EmptyState } from "@/components/empty-state";
import { OutstandingsChart } from "@/components/dashboard/outstandings-chart";
import { RemindersPanel } from "@/components/dashboard/reminders-panel";
import { listOpenReminders } from "@/lib/repo/reminders";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

import { BlockedNotice } from "@/components/reports/blocked-notice";

export const dynamic = "force-dynamic";

export default async function OverviewPage(
  props: {
    searchParams?: Promise<{ from?: string; to?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const fromStr = searchParams?.from;
  const toStr = searchParams?.to;
  
  let startDate: Date | undefined;
  let endDate: Date | undefined;
  
  if (fromStr) startDate = new Date(`${fromStr}T00:00:00.000Z`);
  if (toStr) endDate = new Date(`${toStr}T23:59:59.999Z`);

  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const active = await getActiveCompany(tenant.orgId);
  const [result, openReminders] = active
    ? await Promise.all([
        getOverview(tenant.orgId, active.companyGuid, startDate, endDate),
        listOpenReminders(tenant.orgId, active.companyGuid),
      ])
    : [null, []];

  // Fail closed: when a date range is applied but our postings don't reconcile with
  // Tally, getOverview returns `blocked` — show why, never a number we can't prove.
  if (result?.status === "blocked") {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">
            Key balances synced from TallyPrime.
          </p>
        </div>
        <BlockedNotice
          reason={result.reason}
          mismatches={result.mismatches}
          orphanLedgerNames={result.orphanLedgerNames}
          ledgerCount={result.ledgerCount}
        />
      </div>
    );
  }

  const s = result?.status === "ok" ? result.summary : null;
  const hasData = !!s && (s.ledgerCount > 0 || s.voucherCount > 0);

  // Balances are "as at" a date; activity is "for" a period. Label both so the two
  // kinds of figure are never confused with each other.
  const rangeLabel =
    fromStr && toStr
      ? `${fromStr} → ${toStr}`
      : fromStr
        ? `${fromStr} → now`
        : toStr
          ? `up to ${toStr}`
          : "today";
  const periodHint = s?.dateFiltered ? rangeLabel : "today";
  const balanceHint = s?.asOf ? `as at ${s.asOf}` : "as of now";

  const chartData = s
    ? [
        ...s.topReceivables.map((r) => ({
          name: r.name,
          amount: r.amount,
          kind: "receivable" as const,
        })),
        ...s.topPayables.map((p) => ({
          name: p.name,
          amount: p.amount,
          kind: "payable" as const,
        })),
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">
            Key balances synced from TallyPrime.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="outline" className="gap-1.5 h-8">
            <RefreshCw className="size-3" />
            Last sync {formatRelativeTime(s?.lastSyncedAt ?? null)}
          </Badge>
        </div>
      </div>

      <RemindersPanel reminders={openReminders} />

      {!hasData ? (
        <EmptyState
          icon={Inbox}
          title="No data synced yet"
          description="Run the connector on the PC where TallyPrime is installed. Your ledgers and vouchers will appear here within one sync cycle."
        />
      ) : (
        <>
          {/* Balances — 1 col on phones, 2 on small, 4 on large. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Cash"
              value={formatCurrency(s.cash)}
              icon={Wallet}
              tone="default"
              hint={balanceHint}
            />
            <StatCard
              label="Bank"
              value={formatCurrency(s.bank)}
              icon={Landmark}
              tone="default"
              hint={balanceHint}
            />
            <StatCard
              label="Receivables"
              value={formatCurrency(s.totalReceivables)}
              icon={ArrowDownLeft}
              tone="positive"
              hint={`${s.topReceivables.length} parties owe you · ${balanceHint}`}
            />
            <StatCard
              label="Payables"
              value={formatCurrency(s.totalPayables)}
              icon={ArrowUpRight}
              tone="negative"
              hint={`${s.topPayables.length} parties you owe · ${balanceHint}`}
            />
          </div>

          {/* Period activity + profitability. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Sales"
              value={formatCurrency(s.periodSales)}
              icon={ShoppingCart}
              tone="positive"
              hint={periodHint}
            />
            <StatCard
              label="Purchases"
              value={formatCurrency(s.periodPurchases)}
              icon={Package}
              tone="default"
              hint={periodHint}
            />
            <StatCard
              label="Expenses"
              value={formatCurrency(s.periodExpenses)}
              icon={Receipt}
              tone="default"
              hint={periodHint}
            />
            <StatCard
              label={s.profitLoss >= 0 ? "Profit" : "Loss"}
              value={formatCurrency(Math.abs(s.profitLoss))}
              icon={s.profitLoss >= 0 ? TrendingUp : TrendingDown}
              tone={s.profitLoss >= 0 ? "positive" : "negative"}
              hint={`Income ${formatCurrency(s.income)} · Expense ${formatCurrency(
                s.expense
              )}`}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>Top outstandings</CardTitle>
                <CardDescription>
                  Largest receivables (green) and payables (red).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <OutstandingsChart data={chartData} />
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Who owes you</CardTitle>
                <CardDescription>Top receivables</CardDescription>
              </CardHeader>
              <CardContent className="space-y-1">
                {s.topReceivables.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No receivables.
                  </p>
                ) : (
                  s.topReceivables.map((r) => (
                    <div
                      key={r.tallyGuid}
                      className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-accent"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Receipt className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate text-sm">{r.name}</span>
                      </span>
                      <span className="shrink-0 text-sm font-medium tabular-nums text-success">
                        {formatCurrency(r.amount)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <p className="text-sm text-muted-foreground">
            Looking for details?{" "}
            <Link href="/ledgers" className="text-primary hover:underline">
              Browse all ledgers →
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
