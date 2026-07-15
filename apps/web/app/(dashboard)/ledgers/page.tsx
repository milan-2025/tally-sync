import { redirect } from "next/navigation";
import Link from "next/link";
import { ChevronRight, BookOpen } from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { listLedgers } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";
import { parseDateRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { formatSignedCurrency, cn } from "@/lib/utils";
import { LedgerSearch } from "@/components/ledgers/ledger-search";
import { EmptyState } from "@/components/empty-state";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function LedgersPage({
  searchParams,
}: {
  searchParams: Promise<{
    search?: string;
    page?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const sp = await searchParams;
  const { search } = sp;
  const currentPage = Number(sp.page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const active = await getActiveCompany(tenant.orgId);
  const range = parseDateRange(sp);
  const scope = active
    ? await resolveReportScope(tenant.orgId, active.companyGuid, range)
    : null;

  if (scope?.status === "blocked") {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ledgers</h1>
        </div>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </div>
    );
  }

  // Balances are stated as at the range end when filtered.
  const result =
    active && scope
      ? await listLedgers(tenant.orgId, active.companyGuid, {
          search,
          limit,
          skip,
          asOf: scope.asOf,
        })
      : { data: [], total: 0 };

  const ledgers = result.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ledgers</h1>
          <p className="text-sm text-muted-foreground">
            {result.total} account{result.total === 1 ? "" : "s"}
            {search ? ` matching “${search}”` : ""}
            {range.filtered ? ` · balances as at ${range.toStr ?? "now"}` : ""}.
          </p>
        </div>
        <LedgerSearch />
      </div>

      {ledgers.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={search ? "No matching ledgers" : "No ledgers yet"}
          description={
            search
              ? "Try a different search term."
              : "Run the connector to sync your Tally ledgers."
          }
        />
      ) : (
        <div className="space-y-4">
          <Card className="divide-y p-0 overflow-hidden">
            {ledgers.map((l) => {
              const cr = l.closingBalance < 0;
              return (
                <Link
                  key={l.tallyGuid}
                  href={`/ledgers/${encodeURIComponent(l.tallyGuid)}`}
                  className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{l.name}</div>
                    {l.parent && (
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {l.parent}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <div
                      className={cn(
                        "font-medium tabular-nums",
                        cr ? "text-destructive" : "text-foreground"
                      )}
                    >
                      {formatSignedCurrency(l.closingBalance)}
                    </div>
                    <Badge
                      variant={cr ? "secondary" : "outline"}
                      className="mt-0.5 text-[10px]"
                    >
                      {cr ? "Cr" : "Dr"}
                    </Badge>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              );
            })}
          </Card>
          <Pagination total={result.total} pageSize={limit} />
        </div>
      )}
    </div>
  );
}
