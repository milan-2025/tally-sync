import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { ReconciliationDiagnostics } from "@tally-sync/shared";
import { formatCurrency } from "@/lib/utils";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

/**
 * Shown instead of figures when a date filter is applied but our postings don't
 * reconcile with Tally (see `resolveReportScope` / `reconcileBalances`).
 *
 * Tally only publishes an "as of now" snapshot, so a dated figure has to be added up
 * from vouchers — which is only right if every voucher is here. When they don't tie
 * out we deliberately show nothing: a believable-but-wrong balance is worse than an
 * honest gap.
 *
 * The per-ledger breakdown is the diagnosis. The PATTERN usually names the cause:
 *  - every mismatch is a whole ledger balance (derived 0 vs a real Tally figure)
 *    → those ledgers' history never arrived (classic 90-day-capped connector).
 *  - only a few, by odd amounts → individual vouchers missing, post-dated, or
 *    deleted in Tally but still held here.
 *  - all under one group → something systematic about that group's voucher type.
 */
export function BlockedNotice({
  reason,
  mismatches = [],
  orphanLedgerNames = [],
  ledgerCount,
}: { reason: string } & Partial<ReconciliationDiagnostics>) {
  return (
    <Card className="border-amber-500/40 bg-amber-500/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4.5" />
          Date-filtered figures aren&apos;t available yet
        </CardTitle>
        <CardDescription className="text-foreground">
          To show figures for a past date we add up your vouchers, and that only works
          when every voucher is here. Right now they don&apos;t match what Tally
          reports, so we&apos;re not showing numbers that could be wrong.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">{reason}</p>

        {mismatches.length > 0 && (
          <details className="rounded-lg border bg-background/60">
            <summary className="cursor-pointer select-none px-3 py-2 font-medium">
              Show which accounts don&apos;t match
              {ledgerCount ? ` (${mismatches.length} of ${ledgerCount})` : ""}
            </summary>
            <div className="overflow-x-auto border-t">
              <table className="w-full text-xs">
                <thead className="text-muted-foreground">
                  <tr className="border-b">
                    <th className="px-3 py-2 text-left font-medium">Account</th>
                    <th className="px-3 py-2 text-left font-medium">Group</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Our total
                    </th>
                    <th className="px-3 py-2 text-right font-medium">Tally says</th>
                    <th className="px-3 py-2 text-right font-medium">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {mismatches.map((m) => (
                    <tr key={m.name} className="border-b last:border-0">
                      <td className="px-3 py-1.5 font-medium">{m.name}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {m.parent}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {formatCurrency(m.derived)}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {formatCurrency(m.tallyClosing)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-medium tabular-nums text-destructive">
                        {formatCurrency(m.diff)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              If <strong>Our total</strong> is 0 while Tally shows a real balance, that
              account&apos;s history never arrived — the usual cause is a connector
              older than v0.1.24, which only ever fetched the last 90 days. Installing
              v0.1.24 and running Resync reloads everything from the start of your books.
            </p>
          </details>
        )}

        {orphanLedgerNames.length > 0 && (
          <div className="rounded-lg border bg-background/60 px-3 py-2">
            <p className="font-medium">
              Vouchers referring to accounts that no longer exist
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Usually a ledger renamed in Tally: {orphanLedgerNames.join(", ")}
            </p>
          </div>
        )}

        <p>
          <strong>Fix:</strong> open{" "}
          <Link href="/connectors" className="text-primary hover:underline">
            Connectors
          </Link>{" "}
          and click <strong>Resync</strong> on your device to reload your full history
          from Tally. Clear the date filter to see current figures meanwhile.
        </p>
      </CardContent>
    </Card>
  );
}
