import Link from "next/link";
import { AlertTriangle } from "lucide-react";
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
 */
export function BlockedNotice({ reason }: { reason: string }) {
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
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">{reason}</p>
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
