import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { gstReport, listGroupNames } from "@/lib/repo/statements";
import { parseDateRange, describeRange } from "@/lib/date-range";
import { resolveReportScope } from "@/lib/repo/report-scope";
import { ReportShell } from "@/components/reports/report-shell";
import { BlockedNotice } from "@/components/reports/blocked-notice";
import { FilterSelect } from "@/components/reports/filter-select";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatementPanel } from "@/components/reports/statement-panel";

export const dynamic = "force-dynamic";

export default async function GstReportPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; from?: string; to?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  if (!active) {
    return (
      <ReportShell title="GST Report" subtitle="No active company">
        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          No active company found.
        </div>
      </ReportShell>
    );
  }
  
  const groupNames = await listGroupNames(tenant.orgId, active.companyGuid);
  const options = groupNames.map((name) => ({ value: name, label: name }));

  // Try to default to "Duties & Taxes" if it exists
  const hasDuties = options.some((o) => o.value.toLowerCase() === "duties & taxes");
  const defaultGroup = hasDuties ? "Duties & Taxes" : "";
  
  const resolvedSearchParams = await searchParams;
  const taxGroup = resolvedSearchParams.group || defaultGroup;

  const range = parseDateRange(resolvedSearchParams);
  const scope = await resolveReportScope(tenant.orgId, active.companyGuid, range);

  if (scope.status === "blocked") {
    return (
      <ReportShell
        title="GST Report"
        subtitle={`${active.companyName} · ${describeRange(range)}`}
      >
        <BlockedNotice
          reason={scope.reason}
          mismatches={scope.mismatches}
          orphanLedgerNames={scope.orphanLedgerNames}
          ledgerCount={scope.ledgerCount}
        />
      </ReportShell>
    );
  }

  const summary = taxGroup
    ? await gstReport(tenant.orgId, active.companyGuid, taxGroup, scope.period)
    : { ledgers: [], totalOutput: 0, totalInput: 0, netPayable: 0 };

  return (
    <ReportShell
      title="GST Report"
      subtitle={active.companyName}
    >
      <div className="mb-4 flex items-center justify-end">
        <FilterSelect
          paramName="group"
          options={options}
          defaultValue={defaultGroup}
          placeholder="Select Tax Group..."
        />
      </div>
      {!taxGroup ? (
        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
          Please select a Tax Group to view the GST Report.
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Total Output Tax (Sales)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-emerald-600">{formatCurrency(summary.totalOutput)}</div>
              <p className="text-xs text-muted-foreground mt-1">Total tax collected</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Total Input Tax (Purchase)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-rose-600">{formatCurrency(summary.totalInput)}</div>
              <p className="text-xs text-muted-foreground mt-1">Total tax credit available</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Net GST Payable
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatCurrency(Math.abs(summary.netPayable))} 
                <span className="text-sm text-muted-foreground ml-1">
                  {summary.netPayable >= 0 ? "Cr (Payable)" : "Dr (Refundable)"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">Output minus Input</p>
            </CardContent>
          </Card>
          
          <div className="md:col-span-3">
            <StatementPanel
              title="Tax Ledger Breakdown"
              rows={summary.ledgers.map(l => ({
                name: l.name,
                parent: `Output: ${formatCurrency(l.outputTax)} | Input: ${formatCurrency(l.inputTax)}`,
                amount: Math.abs(l.netAmount)
              }))}
              total={Math.abs(summary.netPayable)}
              totalLabel={`Net ${summary.netPayable >= 0 ? "Payable" : "Refundable"}`}
            />
          </div>
        </div>
      )}
    </ReportShell>
  );
}
