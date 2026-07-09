import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { gstr3bReport } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function Gstr3bPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const start = new Date("2000-01-01");
  const end = new Date("2099-12-31");
  const d = active
    ? await gstr3bReport(tenant.orgId, active.companyGuid, start, end)
    : {
        outwardTaxable: 0,
        outwardIgst: 0,
        outwardCgst: 0,
        outwardSgst: 0,
        itcEligibleIgst: 0,
        itcEligibleCgst: 0,
        itcEligibleSgst: 0
      };

  return (
    <ReportShell
      title="GSTR-3B Returns"
      subtitle={active ? active.companyName : "No active company"}
    >
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>3.1 Details of Outward Supplies and inward supplies liable to reverse charge</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="py-2 text-left font-medium">Nature of Supplies</th>
                    <th className="py-2 text-right font-medium">Total Taxable Value</th>
                    <th className="py-2 text-right font-medium">Integrated Tax</th>
                    <th className="py-2 text-right font-medium">Central Tax</th>
                    <th className="py-2 text-right font-medium">State/UT Tax</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b last:border-0 hover:bg-muted/50">
                    <td className="py-2">(a) Outward taxable supplies (other than zero rated, nil rated and exempted)</td>
                    <td className="py-2 text-right">{formatCurrency(d.outwardTaxable)}</td>
                    <td className="py-2 text-right">{formatCurrency(d.outwardIgst)}</td>
                    <td className="py-2 text-right">{formatCurrency(d.outwardCgst)}</td>
                    <td className="py-2 text-right">{formatCurrency(d.outwardSgst)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>4. Eligible ITC</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="py-2 text-left font-medium">Details</th>
                    <th className="py-2 text-right font-medium">Integrated Tax</th>
                    <th className="py-2 text-right font-medium">Central Tax</th>
                    <th className="py-2 text-right font-medium">State/UT Tax</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b last:border-0 hover:bg-muted/50">
                    <td className="py-2">(A) ITC Available (whether in full or part)</td>
                    <td className="py-2 text-right">{formatCurrency(d.itcEligibleIgst)}</td>
                    <td className="py-2 text-right">{formatCurrency(d.itcEligibleCgst)}</td>
                    <td className="py-2 text-right">{formatCurrency(d.itcEligibleSgst)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </ReportShell>
  );
}
