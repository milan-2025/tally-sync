"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, Check, ChevronDown, ChevronRight, X } from "lucide-react";
import type { SalesOrderView, PartyOrderSummary } from "@/lib/repo/orders";
import type { ReminderView } from "@/lib/repo/reminders";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";

/**
 * Sales-order billing tracker. Every order carries a "Bill created" /
 * "Bill not created" flag, parties roll those up, and both levels can carry a
 * follow-up reminder. Reminders are OUR data only — nothing here writes to Tally.
 */

type StatusFilter = "all" | "unbilled" | "partial" | "billed";

const STATUS_BADGE: Record<
  SalesOrderView["status"],
  { label: string; variant: "success" | "warning" | "destructive" }
> = {
  billed: { label: "Bill created", variant: "success" },
  partial: { label: "Partially billed", variant: "warning" },
  unbilled: { label: "Bill not created", variant: "destructive" },
};

function todayPlus(days: number): string {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

/** Inline reminder editor: shows the open reminder if one exists, else a set-form. */
function ReminderControl({
  companyGuid,
  kind,
  targetId,
  targetLabel,
  reminder,
}: {
  companyGuid: string;
  kind: "order" | "party";
  targetId: string;
  targetLabel: string;
  reminder?: ReminderView;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dueAt, setDueAt] = useState(todayPlus(3));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const call = async (method: string, body: unknown) => {
    setBusy(true);
    try {
      await fetch("/api/reminders", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      router.refresh();
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  if (reminder) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Badge
          variant={reminder.overdue ? "destructive" : "secondary"}
          title={reminder.note || undefined}
        >
          <BellRing className="size-3" />
          {formatDate(reminder.dueAt)}
        </Badge>
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          title="Mark reminder done"
          disabled={busy}
          onClick={() => call("PATCH", { reminderId: reminder.id, status: "done" })}
        >
          <Check className="size-3.5" />
        </Button>
      </span>
    );
  }

  if (!open) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Bell className="size-3.5" />
        Remind
      </Button>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Input
        type="date"
        value={dueAt}
        onChange={(e) => setDueAt(e.target.value)}
        className="h-7 w-34 text-xs"
      />
      <Input
        placeholder="Note (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="h-7 w-36 text-xs"
      />
      <Button
        size="sm"
        className="h-7"
        disabled={busy || !dueAt}
        onClick={() =>
          call("POST", { companyGuid, kind, targetId, targetLabel, note, dueAt })
        }
      >
        Set
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        onClick={() => setOpen(false)}
      >
        <X className="size-3.5" />
      </Button>
    </span>
  );
}

export function OrdersView({
  companyGuid,
  orders,
  parties,
  reminders,
}: {
  companyGuid: string;
  orders: SalesOrderView[];
  parties: PartyOrderSummary[];
  /** Open reminders keyed "kind:targetId". */
  reminders: Record<string, ReminderView>;
}) {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);

  const shown =
    filter === "all" ? orders : orders.filter((o) => o.status === filter);
  const flagged = parties.filter((p) => !p.allBilled);

  const counts = {
    all: orders.length,
    unbilled: orders.filter((o) => o.status === "unbilled").length,
    partial: orders.filter((o) => o.status === "partial").length,
    billed: orders.filter((o) => o.status === "billed").length,
  };

  return (
    <div className="space-y-6">
      {/* Parties still awaiting bills */}
      {flagged.length > 0 && (
        <Card className="p-0 overflow-hidden">
          <div className="px-4 py-3 border-b">
            <h2 className="text-sm font-semibold">
              Parties with bills pending ({flagged.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Party</TableHead>
                  <TableHead className="text-right">Orders pending</TableHead>
                  <TableHead className="text-right">Amount pending</TableHead>
                  <TableHead>Reminder</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flagged.map((p) => (
                  <TableRow key={p.partyName}>
                    <TableCell className="font-medium">
                      {p.partyName}
                      <Badge variant="destructive" className="ml-2">
                        Bill not created
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.unbilledCount} of {p.orderCount}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCurrency(p.pendingAmount)}
                    </TableCell>
                    <TableCell>
                      <ReminderControl
                        companyGuid={companyGuid}
                        kind="party"
                        targetId={p.partyName}
                        targetLabel={p.partyName}
                        reminder={reminders[`party:${p.partyName}`]}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {/* Status filter */}
      <div className="flex flex-wrap gap-2 no-print">
        {(
          [
            ["all", "All"],
            ["unbilled", "Bill not created"],
            ["partial", "Partially billed"],
            ["billed", "Bill created"],
          ] as [StatusFilter, string][]
        ).map(([key, label]) => (
          <Button
            key={key}
            variant={filter === key ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(key)}
          >
            {label} ({counts[key]})
          </Button>
        ))}
      </div>

      {/* Orders */}
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>Date</TableHead>
                <TableHead>Order No.</TableHead>
                <TableHead>Party</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Pending</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Reminder</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-muted-foreground"
                  >
                    {orders.length === 0
                      ? "No sales orders synced yet."
                      : "No orders match this filter."}
                  </TableCell>
                </TableRow>
              ) : (
                shown.map((o) => {
                  const badge = STATUS_BADGE[o.status];
                  const isOpen = expanded === o.tallyGuid;
                  return (
                    <Fragment key={o.tallyGuid}>
                      <TableRow>
                        <TableCell className="pr-0">
                          {o.bills.length > 0 && (
                            <button
                              className="text-muted-foreground"
                              onClick={() =>
                                setExpanded(isOpen ? null : o.tallyGuid)
                              }
                              aria-label="Show linked bills"
                            >
                              {isOpen ? (
                                <ChevronDown className="size-4" />
                              ) : (
                                <ChevronRight className="size-4" />
                              )}
                            </button>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDate(o.date)}
                        </TableCell>
                        <TableCell>{o.voucherNumber || "—"}</TableCell>
                        <TableCell className="font-medium">
                          {o.partyName || "—"}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCurrency(o.amount)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {o.status === "billed" ? "—" : formatCurrency(o.pendingAmount)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </TableCell>
                        <TableCell>
                          <ReminderControl
                            companyGuid={companyGuid}
                            kind="order"
                            targetId={o.tallyGuid}
                            targetLabel={`Order ${o.voucherNumber} · ${o.partyName}`}
                            reminder={reminders[`order:${o.tallyGuid}`]}
                          />
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className="bg-muted/40">
                          <TableCell />
                          <TableCell colSpan={7} className="py-2">
                            <div className="text-xs text-muted-foreground space-y-1">
                              {o.bills.map((b, i) => (
                                <div key={i} className="flex flex-wrap gap-x-3">
                                  <span className="font-medium text-foreground">
                                    Bill {b.voucherNumber || "—"}
                                  </span>
                                  <span>{formatDate(b.date)}</span>
                                  <span className="tabular-nums">
                                    {formatCurrency(b.amount)}
                                  </span>
                                  <span>
                                    {b.matchedBy === "reference"
                                      ? "linked in Tally"
                                      : "matched by party + amount"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
