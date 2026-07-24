import type { DayBookDay } from "@/lib/repo/statements";
import { formatCurrency } from "@/lib/utils";
import { Card } from "@/components/ui/card";

function formatDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Day-wise listing of vouchers with their full Dr/Cr ledger lines — a book an
 * accountant can re-key from (or print) to recreate entries in a fresh Tally.
 */
export function DayBookView({
  days,
  voucherCount,
  excludedCount,
  filtered,
}: {
  days: DayBookDay[];
  voucherCount: number;
  excludedCount: number;
  filtered: boolean;
}) {
  if (voucherCount === 0) {
    return (
      <Card className="p-8 text-center text-sm text-muted-foreground">
        No vouchers found{filtered ? " in this date range" : ""}.
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground no-print">
        {voucherCount} voucher{voucherCount === 1 ? "" : "s"}
        {excludedCount > 0
          ? ` · ${excludedCount} optional/cancelled voucher${excludedCount === 1 ? "" : "s"} hidden (they post nothing)`
          : ""}
        . Use the “From” date above to list only entries after a given day.
      </p>

      {days.map((day) => (
        <section key={day.date} className="space-y-2">
          <h3 className="sticky top-14 z-10 -mx-1 bg-background/95 px-1 py-1 text-sm font-semibold backdrop-blur">
            {formatDay(day.date)}
            <span className="ml-2 font-normal text-muted-foreground">
              · {day.vouchers.length} voucher{day.vouchers.length === 1 ? "" : "s"}
            </span>
          </h3>

          <div className="space-y-2">
            {day.vouchers.map((v, i) => (
              <Card key={i} className="p-3">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <span className="font-medium">{v.voucherType}</span>
                    {v.voucherNumber && (
                      <span className="text-muted-foreground"> · #{v.voucherNumber}</span>
                    )}
                    {v.partyName && (
                      <span className="text-muted-foreground"> · {v.partyName}</span>
                    )}
                  </div>
                  <div className="shrink-0 text-sm font-medium tabular-nums">
                    {formatCurrency(v.amount)}
                  </div>
                </div>

                {v.narration && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{v.narration}</p>
                )}

                <table className="mt-2 w-full text-sm">
                  <tbody>
                    {v.lines.map((l, j) => {
                      const isDr = l.debit > 0;
                      return (
                        <tr key={j} className="border-t border-border/60">
                          <td className="w-9 py-1 pr-2 align-top text-xs text-muted-foreground">
                            {isDr ? "Dr" : "Cr"}
                          </td>
                          <td className="py-1 pr-2">
                            {isDr ? (
                              l.ledgerName
                            ) : (
                              <span className="pl-5 text-muted-foreground">
                                To {l.ledgerName}
                              </span>
                            )}
                          </td>
                          <td className="w-28 py-1 pr-3 text-right tabular-nums">
                            {isDr ? formatCurrency(l.debit) : ""}
                          </td>
                          <td className="w-28 py-1 text-right tabular-nums">
                            {!isDr ? formatCurrency(l.credit) : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
