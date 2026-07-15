import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { listOutstandings } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";
import { parseDateRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { OutstandingsView } from "@/components/outstandings/outstandings-view";
import { BlockedNotice } from "@/components/reports/blocked-notice";

export const dynamic = "force-dynamic";

export default async function OutstandingsPage({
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

  const header = (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Outstandings</h1>
      <p className="text-sm text-muted-foreground">
        Receivables you&apos;re owed and payables you owe
        {range.filtered ? `, as at ${range.toStr ?? "now"}` : ""}.
      </p>
    </div>
  );

  if (scope?.status === "blocked") {
    return (
      <div className="space-y-6">
        {header}
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </div>
    );
  }

  // Outstandings are balances → as at the range end.
  const [receivablesRes, payablesRes] =
    active && scope
      ? await Promise.all([
          listOutstandings(
            tenant.orgId,
            active.companyGuid,
            "receivable",
            500,
            0,
            scope.asOf
          ),
          listOutstandings(
            tenant.orgId,
            active.companyGuid,
            "payable",
            500,
            0,
            scope.asOf
          ),
        ])
      : [
          { data: [], total: 0, totalAmount: 0 },
          { data: [], total: 0, totalAmount: 0 },
        ];

  return (
    <div className="space-y-6">
      {header}
      <OutstandingsView
        receivables={receivablesRes.data}
        payables={payablesRes.data}
      />
    </div>
  );
}
