import type { BookRow } from "@/lib/repo/statements";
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

export function BookTable({
  openingBalance,
  closingBalance,
  rows,
  emptyLabel,
}: {
  openingBalance: number;
  closingBalance: number;
  rows: BookRow[];
  emptyLabel: string;
}) {
  return (
    <Card className="p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Particulars</TableHead>
              <TableHead>Vch Type</TableHead>
              <TableHead>Vch No.</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow className="bg-muted/50 font-medium">
              <TableCell colSpan={4}>Opening Balance</TableCell>
              <TableCell className="text-right tabular-nums text-emerald-600">
                {openingBalance > 0 ? formatCurrency(openingBalance) : ""}
              </TableCell>
              <TableCell className="text-right tabular-nums text-rose-600">
                {openingBalance < 0 ? formatCurrency(-openingBalance) : ""}
              </TableCell>
              <TableCell className="text-right tabular-nums font-semibold">
                {formatCurrency(Math.abs(openingBalance))} <span className="text-xs text-muted-foreground ml-1">{openingBalance >= 0 ? "Dr" : "Cr"}</span>
              </TableCell>
            </TableRow>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  {emptyLabel}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r, i) => (
                <TableRow key={`${r.voucherNumber}-${i}`}>
                  <TableCell className="text-muted-foreground whitespace-nowrap">
                    {formatDate(r.date)}
                  </TableCell>
                  <TableCell className="font-medium">{r.particulars}</TableCell>
                  <TableCell className="text-muted-foreground text-xs">{r.voucherType}</TableCell>
                  <TableCell className="text-muted-foreground text-xs">{r.voucherNumber || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums text-emerald-600">
                    {r.dr > 0 ? formatCurrency(r.dr) : ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-rose-600">
                    {r.cr > 0 ? formatCurrency(r.cr) : ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCurrency(Math.abs(r.balance))} <span className="text-xs text-muted-foreground ml-1">{r.balance >= 0 ? "Dr" : "Cr"}</span>
                  </TableCell>
                </TableRow>
              ))
            )}
            <TableRow className="border-t-2 font-semibold bg-muted/50">
              <TableCell colSpan={4}>Closing Balance</TableCell>
              <TableCell className="text-right tabular-nums text-emerald-600">
                {closingBalance > 0 ? formatCurrency(closingBalance) : ""}
              </TableCell>
              <TableCell className="text-right tabular-nums text-rose-600">
                {closingBalance < 0 ? formatCurrency(-closingBalance) : ""}
              </TableCell>
              <TableCell className="text-right tabular-nums font-semibold">
                {formatCurrency(Math.abs(closingBalance))} <span className="text-xs text-muted-foreground ml-1">{closingBalance >= 0 ? "Dr" : "Cr"}</span>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}
