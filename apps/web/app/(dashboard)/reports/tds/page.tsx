import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { tdsReport } from "@/lib/repo/statements";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/utils";

export default async function TdsReportPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  
  const resolvedParams = await searchParams;

  const month = resolvedParams.month || new Date().toISOString().slice(0, 7);
  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);

  let data = null;
  if (active) {
    data = await tdsReport(tenant.orgId, active.companyGuid, start, end);
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">TDS Report (Form 26Q)</h1>
        <p className="text-sm text-muted-foreground">
          Tax Deducted at Source aggregated by Section and PAN.
        </p>
      </div>

      {!active ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            No active company selected.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <div className="space-y-1">
                <CardTitle>Deductions for {start.toLocaleString("default", { month: "long", year: "numeric" })}</CardTitle>
                <CardDescription>Consolidated view of TDS deductions</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {!data || data.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No TDS deductions recorded for this period.
                </p>
              ) : (
                <div className="rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-left">
                        <th className="p-3 font-medium">Section Code</th>
                        <th className="p-3 font-medium">Deductee PAN</th>
                        <th className="p-3 font-medium">Party Name</th>
                        <th className="p-3 font-medium text-right">Transactions</th>
                        <th className="p-3 font-medium text-right">Taxable Value</th>
                        <th className="p-3 font-medium text-right">TDS Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.map((r, i) => (
                        <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                          <td className="p-3">{r.sectionCode}</td>
                          <td className="p-3">{r.deducteePan}</td>
                          <td className="p-3">{r.partyName}</td>
                          <td className="p-3 text-right">{r.transactions}</td>
                          <td className="p-3 text-right tabular-nums">{formatCurrency(r.taxableValue)}</td>
                          <td className="p-3 text-right tabular-nums text-destructive font-medium">
                            {formatCurrency(r.tdsAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
