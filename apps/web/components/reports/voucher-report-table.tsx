import type { VoucherReportRow } from "@/lib/repo/statements";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";

export function VoucherReportTable({
  rows,
  total,
  emptyLabel,
}: {
  rows: VoucherReportRow[];
  total: number;
  emptyLabel: string;
}) {
  return (
    <Card className="p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>No.</TableHead>
              <TableHead>Party</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                  {emptyLabel}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r, i) => (
                <TableRow key={`${r.voucherNumber}-${i}`}>
                  <TableCell className="text-muted-foreground">
                    {formatDate(r.date)}
                  </TableCell>
                  <TableCell>{r.voucherNumber || "—"}</TableCell>
                  <TableCell className="font-medium">{r.partyName || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCurrency(r.amount)}
                  </TableCell>
                </TableRow>
              ))
            )}
            {rows.length > 0 && (
              <TableRow className="border-t-2 font-semibold">
                <TableCell colSpan={3}>Total ({rows.length})</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCurrency(total)}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}
