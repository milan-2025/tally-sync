import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { trialBalance } from "@/lib/repo/statements";
import { formatCurrency } from "@/lib/utils";
import { ReportShell } from "@/components/reports/report-shell";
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

export default async function TrialBalancePage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  const active = await getActiveCompany(tenant.orgId);
  const data = active
    ? await trialBalance(tenant.orgId, active.companyGuid)
    : { rows: [], totalDr: 0, totalCr: 0 };

  return (
    <ReportShell
      title="Trial Balance"
      subtitle={active ? active.companyName : "No active company"}
    >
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
