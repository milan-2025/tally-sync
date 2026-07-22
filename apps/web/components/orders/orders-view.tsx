"use client";

import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import type { SalesOrderView, PartyOrderSummary } from "@/lib/repo/orders";
import type { ReminderView } from "@/lib/repo/reminders";
import { formatCurrency, formatDate, cn } from "@/lib/utils";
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
 *
 * Responsive: a full table on md+ screens, stacked cards on phones. Search and
 * pagination are client-side (the full order list is already loaded).
 */

type StatusFilter = "all" | "unbilled" | "partial" | "billed";

const PAGE_SIZE = 25;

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

/** Linked-bill lines shown under an expanded order (both layouts). */
function BillLines({ bills }: { bills: SalesOrderView["bills"] }) {
  return (
    <div className="text-xs text-muted-foreground space-y-1">
      {bills.map((b, i) => (
        <div key={i} className="flex flex-wrap gap-x-3">
          <span className="font-medium text-foreground">
            Bill {b.voucherNumber || "—"}
          </span>
          <span>{formatDate(b.date)}</span>
          <span className="tabular-nums">{formatCurrency(b.amount)}</span>
          <span>
            {b.matchedBy === "reference"
              ? "linked in Tally"
              : "matched by party + amount"}
          </span>
        </div>
      ))}
    </div>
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
  const [filter, setFilterRaw] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showParties, setShowParties] = useState(true);

  // Any filter change restarts from page 1.
  const setFilter = (f: StatusFilter) => {
    setFilterRaw(f);
    setPage(1);
  };
  const setSearch = (v: string) => {
    setQ(v);
    setPage(1);
  };

  const needle = q.trim().toLowerCase();
  const matchesSearch = (o: SalesOrderView) =>
    !needle ||
    o.partyName.toLowerCase().includes(needle) ||
    o.voucherNumber.toLowerCase().includes(needle);

  const searched = useMemo(
    () => orders.filter(matchesSearch),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, needle]
  );
  const shown =
    filter === "all" ? searched : searched.filter((o) => o.status === filter);

  const totalPages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = shown.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const flagged = parties.filter(
    (p) => !p.allBilled && (!needle || p.partyName.toLowerCase().includes(needle))
  );

  const counts = {
    all: searched.length,
    unbilled: searched.filter((o) => o.status === "unbilled").length,
    partial: searched.filter((o) => o.status === "partial").length,
    billed: searched.filter((o) => o.status === "billed").length,
  };

  return (
    <div className="space-y-6">
      {/* Search */}
      <div className="relative w-full sm:max-w-xs no-print">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search party or order no…"
          className="pl-9"
          aria-label="Search sales orders"
        />
      </div>

      {/* Parties still awaiting bills */}
      {flagged.length > 0 && (
        <Card className="p-0 overflow-hidden">
          <button
            className="flex w-full items-center justify-between px-4 py-3 border-b text-left"
            onClick={() => setShowParties((s) => !s)}
          >
            <h2 className="text-sm font-semibold">
              Parties with bills pending ({flagged.length})
            </h2>
            <ChevronDown
              className={cn(
                "size-4 text-muted-foreground transition-transform",
                !showParties && "-rotate-90"
              )}
            />
          </button>
          {showParties && (
            <ul className="divide-y">
              {flagged.map((p) => (
                <li
                  key={p.partyName}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{p.partyName}</span>
                      <Badge variant="destructive">Bill not created</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {p.unbilledCount} of {p.orderCount} orders pending ·{" "}
                      <span className="tabular-nums">
                        {formatCurrency(p.pendingAmount)}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <ReminderControl
                      companyGuid={companyGuid}
                      kind="party"
                      targetId={p.partyName}
                      targetLabel={p.partyName}
                      reminder={reminders[`party:${p.partyName}`]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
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

      {/* ---- Phone layout: stacked cards ---- */}
      <div className="space-y-3 md:hidden">
        {pageRows.length === 0 ? (
          <Card className="py-8 text-center text-sm text-muted-foreground">
            {orders.length === 0
              ? "No sales orders synced yet."
              : "No orders match."}
          </Card>
        ) : (
          pageRows.map((o) => {
            const badge = STATUS_BADGE[o.status];
            const isOpen = expanded === o.tallyGuid;
            return (
              <Card key={o.tallyGuid} className="gap-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{o.partyName || "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      #{o.voucherNumber || "—"} · {formatDate(o.date)}
                    </div>
                  </div>
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="tabular-nums font-medium">
                    {formatCurrency(o.amount)}
                  </span>
                  {o.status !== "billed" && (
                    <span className="text-xs text-destructive tabular-nums">
                      {formatCurrency(o.pendingAmount)} pending
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <ReminderControl
                    companyGuid={companyGuid}
                    kind="order"
                    targetId={o.tallyGuid}
                    targetLabel={`Order ${o.voucherNumber} · ${o.partyName}`}
                    reminder={reminders[`order:${o.tallyGuid}`]}
                  />
                  {o.bills.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-muted-foreground"
                      onClick={() => setExpanded(isOpen ? null : o.tallyGuid)}
                    >
                      {isOpen ? "Hide bills" : `Bills (${o.bills.length})`}
                    </Button>
                  )}
                </div>
                {isOpen && <BillLines bills={o.bills} />}
              </Card>
            );
          })
        )}
      </div>

      {/* ---- Desktop layout: table ---- */}
      <Card className="hidden p-0 overflow-hidden md:block">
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
              {pageRows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-muted-foreground"
                  >
                    {orders.length === 0
                      ? "No sales orders synced yet."
                      : "No orders match."}
                  </TableCell>
                </TableRow>
              ) : (
                pageRows.map((o) => {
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
                          {o.status === "billed"
                            ? "—"
                            : formatCurrency(o.pendingAmount)}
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
                            <BillLines bills={o.bills} />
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

      {/* Pagination */}
      {shown.length > PAGE_SIZE && (
        <div className="flex items-center justify-between no-print">
          <span className="text-sm text-muted-foreground">
            {(safePage - 1) * PAGE_SIZE + 1}–
            {Math.min(safePage * PAGE_SIZE, shown.length)} of {shown.length}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => setPage(safePage - 1)}
            >
              <ChevronLeft className="size-4" />
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage(safePage + 1)}
            >
              Next
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
