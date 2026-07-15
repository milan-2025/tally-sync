import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { trialBalance } from "@/lib/repo/statements";
import { parseDateRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { formatCurrency } from "@/lib/utils";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";

export const dynamic = "force-dynamic";

export default async function TrialBalancePage({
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

  // A trial balance is an as-at statement → scope.asOf.
  const subtitle = active
    ? `${active.companyName}${range.filtered ? ` · as at ${range.toStr ?? "now"}` : ""}`
    : "No active company";

  if (scope?.status === "blocked") {
    return (
      <ReportShell title="Trial Balance" subtitle={subtitle}>
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  const data =
    active && scope
      ? await trialBalance(tenant.orgId, active.companyGuid, scope.asOf)
      : { rows: [], totalDr: 0, totalCr: 0 };

  return (
    <ReportShell title="Trial Balance" subtitle={subtitle}>
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ledger</TableHead>
                <TableHead>Group</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.name}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell className="text-muted-foreground">{r.parent}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.dr ? formatCurrency(r.dr) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.cr ? formatCurrency(r.cr) : "—"}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="border-t-2 font-semibold">
                <TableCell colSpan={2}>Total</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCurrency(data.totalDr)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCurrency(data.totalCr)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </Card>
    </ReportShell>
  );
}
