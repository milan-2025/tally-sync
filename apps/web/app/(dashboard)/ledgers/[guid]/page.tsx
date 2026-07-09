import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, FileText } from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { getLedgerByGuid, listVouchersForParty } from "@/lib/repo/reports";
import { getActiveCompany } from "@/lib/repo/companies";
import { formatSignedCurrency, formatCurrency, formatDate, cn } from "@/lib/utils";
import { EmptyState } from "@/components/empty-state";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function LedgerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ guid: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const { guid } = await params;
  const { page } = await searchParams;
  const currentPage = Number(page) || 1;
  const limit = 25;
  const skip = (currentPage - 1) * limit;

  const active = await getActiveCompany(tenant.orgId);
  if (!active) notFound();
  const ledger = await getLedgerByGuid(
    tenant.orgId,
    active.companyGuid,
    decodeURIComponent(guid)
  );
  if (!ledger) notFound();

  const { data: vouchers, total } = await listVouchersForParty(
    tenant.orgId,
    active.companyGuid,
    ledger.name,
    limit,
    skip
  );
  const cr = ledger.closingBalance < 0;

  return (
    <div className="space-y-6">
      <Link
        href="/ledgers"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        All ledgers
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{ledger.name}</h1>
          {ledger.parent && (
            <Badge variant="secondary" className="mt-2">
              {ledger.parent}
            </Badge>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5 gap-1">
          <span className="text-sm text-muted-foreground">Closing balance</span>
          <span
            className={cn(
              "text-2xl font-semibold tabular-nums",
              cr ? "text-destructive" : "text-foreground"
            )}
          >
            {formatSignedCurrency(ledger.closingBalance)}{" "}
            <span className="text-base font-normal text-muted-foreground">
              {cr ? "Cr" : "Dr"}
            </span>
          </span>
        </Card>
        <Card className="p-5 gap-1">
          <span className="text-sm text-muted-foreground">Opening balance</span>
          <span className="text-2xl font-semibold tabular-nums">
            {formatSignedCurrency(ledger.openingBalance)}
          </span>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent vouchers</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {vouchers.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No vouchers"
              description="No transactions reference this party yet."
              className="m-6 border-0"
            />
          ) : (
            <div className="space-y-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>No.</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vouchers.map((v) => (
                    <TableRow key={v.tallyGuid}>
                      <TableCell className="text-muted-foreground">
                        {formatDate(v.date)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{v.voucherType || "—"}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {v.voucherNumber || "—"}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatCurrency(v.amount)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Pagination total={total} pageSize={limit} />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
