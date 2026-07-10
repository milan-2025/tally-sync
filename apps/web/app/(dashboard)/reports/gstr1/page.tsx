import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { gstr1Report } from "@/lib/repo/statements";
import { ReportShell } from "@/components/reports/report-shell";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function Gstr1Page() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const start = new Date("2000-01-01");
  const end = new Date("2099-12-31");
  const d = active
    ? await gstr1Report(tenant.orgId, active.companyGuid, start, end)
    : { b2b: [], b2c: [], hsnSummary: [] };

  return (
    <ReportShell
      title="GSTR-1 Returns"
      subtitle={active ? active.companyName : "No active company"}
    >
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>B2B Invoices (Registered)</CardTitle>
          </CardHeader>
          <CardContent>
            {d.b2b.length === 0 ? (
              <p className="text-muted-foreground text-sm">No B2B invoices found.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="py-2 text-left font-medium">GSTIN/UIN</th>
                      <th className="py-2 text-left font-medium">Receiver Name</th>
                      <th className="py-2 text-left font-medium">Invoice No.</th>
                      <th className="py-2 text-left font-medium">Date</th>
                      <th className="py-2 text-right font-medium">Invoice Value</th>
                      <th className="py-2 text-left font-medium">Place Of Supply</th>
                      <th className="py-2 text-right font-medium">Taxable Value</th>
                      <th className="py-2 text-right font-medium">Integrated Tax</th>
                      <th className="py-2 text-right font-medium">Central Tax</th>
                      <th className="py-2 text-right font-medium">State/UT Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.b2b.map((r, i) => (
                      <tr key={i} className="border-b last:border-0 hover:bg-muted/50">
                        <td className="py-2">{r.gstin}</td>
                        <td className="py-2">{r.partyName}</td>
                        <td className="py-2">{r.invoiceNumber}</td>
                        <td className="py-2">{r.invoiceDate}</td>
                        <td className="py-2 text-right">{formatCurrency(r.invoiceValue)}</td>
                        <td className="py-2">{r.state}</td>
                        <td className="py-2 text-right">{formatCurrency(r.taxableValue)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.igstAmount)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.cgstAmount)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.sgstAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>B2C (Others) Invoices</CardTitle>
          </CardHeader>
          <CardContent>
            {d.b2c.length === 0 ? (
              <p className="text-muted-foreground text-sm">No B2C invoices found.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="py-2 text-left font-medium">Place Of Supply</th>
                      <th className="py-2 text-right font-medium">Rate</th>
                      <th className="py-2 text-right font-medium">Taxable Value</th>
                      <th className="py-2 text-right font-medium">Integrated Tax</th>
                      <th className="py-2 text-right font-medium">Central Tax</th>
                      <th className="py-2 text-right font-medium">State/UT Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.b2c.map((r, i) => (
                      <tr key={i} className="border-b last:border-0 hover:bg-muted/50">
                        <td className="py-2">{r.state}</td>
                        <td className="py-2 text-right">{r.taxRate}%</td>
                        <td className="py-2 text-right">{formatCurrency(r.taxableValue)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.igstAmount)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.cgstAmount)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.sgstAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>HSN Summary</CardTitle>
          </CardHeader>
          <CardContent>
            {(!d.hsnSummary || d.hsnSummary.length === 0) ? (
              <p className="text-muted-foreground text-sm">No HSN summary data found.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="py-2 text-left font-medium">HSN/SAC</th>
                      <th className="py-2 text-right font-medium">Taxable Value</th>
                      <th className="py-2 text-right font-medium">Integrated Tax</th>
                      <th className="py-2 text-right font-medium">Central Tax</th>
                      <th className="py-2 text-right font-medium">State/UT Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.hsnSummary.map((r, i) => (
                      <tr key={i} className="border-b last:border-0 hover:bg-muted/50">
                        <td className="py-2">{r.hsnCode}</td>
                        <td className="py-2 text-right">{formatCurrency(r.taxableValue)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.igstAmount)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.cgstAmount)}</td>
                        <td className="py-2 text-right">{formatCurrency(r.sgstAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </ReportShell>
  );
}
