import { cn, formatCurrency } from "@/lib/utils";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import type { AmountRow } from "@/lib/repo/statements";

export function StatementPanel({
  title,
  rows,
  total,
  totalLabel,
  extra,
  className,
}: {
  title: string;
  rows: AmountRow[];
  total: number;
  totalLabel: string;
  extra?: { label: string; amount: number };
  className?: string;
}) {
  return (
    <Card className={cn("h-fit", className)}>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y border-t">
          {rows.length === 0 ? (
            <p className="px-5 py-6 text-center text-sm text-muted-foreground">
              Nothing to show.
            </p>
          ) : (
            rows.map((r) => (
              <div
                key={r.name}
                className="flex items-center justify-between gap-3 px-5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm">{r.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {r.parent}
                  </div>
                </div>
                <span className="shrink-0 text-sm tabular-nums">
                  {formatCurrency(r.amount)}
                </span>
              </div>
            ))
          )}
          {extra && (
            <div className="flex items-center justify-between gap-3 px-5 py-2.5 font-medium">
              <span>{extra.label}</span>
              <span className="tabular-nums">{formatCurrency(extra.amount)}</span>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between border-t-2 px-5 py-3 font-semibold">
          <span>{totalLabel}</span>
          <span className="tabular-nums">{formatCurrency(total)}</span>
        </div>
      </CardContent>
    </Card>
  );
}
