"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, CheckCircle2, XCircle, Clock } from "lucide-react";
import type { WriteVoucherPayload } from "@tally-sync/shared";
import type { CommandView } from "@/lib/repo/commands";
import { formatRelativeTime, formatCurrency } from "@/lib/utils";
import { GstSection } from "@/components/gst-section";
import { DEFAULT_GST, gstTaxLines } from "@/lib/gst";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

// Preset expense categories → the ledger they post to (editable). The ledgers
// should exist in Tally (create once via Masters → Expense head).
const CATEGORIES = [
  "Office Expenses",
  "Internet Bill",
  "Electricity Bill",
  "Travel Expense",
  "Petty Cash",
  "Employee Reimbursement",
  "Other",
];

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function ExpenseForm({
  companyGuid,
  companyName,
  ledgerNames,
  recentCommands,
}: {
  companyGuid: string | null;
  companyName: string | null;
  ledgerNames: string[];
  recentCommands: CommandView[];
}) {
  const router = useRouter();
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [ledger, setLedger] = useState(CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [paidFrom, setPaidFrom] = useState("Cash");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(today());
  const [gst, setGst] = useState(DEFAULT_GST);
  const [enableTds, setEnableTds] = useState(false);
  const [tdsSection, setTdsSection] = useState("");
  const [tdsLedger, setTdsLedger] = useState("");
  const [tdsAmountStr, setTdsAmountStr] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const num = (s: string) => {
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };
  const base = num(amount);
  const taxLines = gstTaxLines(base, gst);
  const gstAmount = taxLines.reduce((s, t) => s + t.amount, 0);
  const tdsAmount = enableTds ? num(tdsAmountStr) : 0;
  const total = base + gstAmount - tdsAmount;
  const canSubmit =
    !!companyGuid &&
    !!ledger.trim() &&
    !!paidFrom.trim() &&
    base > 0 &&
    (!enableTds || (!!tdsSection.trim() && !!tdsLedger.trim() && tdsAmount > 0)) &&
    !busy;

  function pickCategory(c: string) {
    setCategory(c);
    if (c !== "Other") setLedger(c);
  }

  async function submit() {
    if (!companyGuid) return;
    setBusy(true);
    setError(null);
    // An expense is a Payment: Dr expense (+ input GST), Cr cash/bank for total.
    const narration = reference.trim() ? `${category} · Ref: ${reference.trim()}` : category;
    const payload: WriteVoucherPayload = {
      voucherKind: "Payment",
      date,
      narration,
      lines: [
        { ledgerName: ledger.trim(), drCr: "dr", amount: base },
        ...taxLines.map((t) => ({
          ledgerName: t.ledgerName,
          drCr: "dr" as const,
          amount: t.amount,
        })),
        ...(enableTds && tdsAmount > 0 ? [{ ledgerName: tdsLedger.trim(), drCr: "cr" as const, amount: tdsAmount }] : []),
        { ledgerName: paidFrom.trim(), drCr: "cr", amount: total },
      ],
      tdsBreakups: enableTds && tdsAmount > 0 ? [{
        ledgerName: ledger.trim(),
        sectionCode: tdsSection.trim(),
        taxableValue: base,
        tdsAmount: tdsAmount,
        rate: (tdsAmount / base) * 100,
      }] : undefined,
    };
    const res = await fetch("/api/commands/vouchers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyGuid, payload }),
    });
    setBusy(false);
    if (res.ok) {
      setAmount("");
      setReference("");
      setTdsAmountStr("");
      router.refresh();
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Could not record the expense.");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <Card>
        <CardHeader>
          <CardTitle>Record an expense</CardTitle>
          <CardDescription>
            {companyName
              ? `Posts a payment to ${companyName} through the connector.`
              : "No active company — pair and sync a connector first."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <datalist id="expense-ledger-options">
            {ledgerNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Category</label>
              <select
                className={inputCls}
                value={category}
                onChange={(e) => pickCategory(e.target.value)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Expense ledger</label>
              <input
                className={inputCls}
                list="expense-ledger-options"
                value={ledger}
                onChange={(e) => setLedger(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Amount</label>
              <input
                className={`${inputCls} text-right tabular-nums`}
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Paid from</label>
              <input
                className={inputCls}
                list="expense-ledger-options"
                placeholder="Cash / Bank"
                value={paidFrom}
                onChange={(e) => setPaidFrom(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Date</label>
              <input
                type="date"
                className={inputCls}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium">
              Reference / cheque no.{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <input
              className={inputCls}
              placeholder="e.g. cheque no. or transaction ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>

          <GstSection ledgerNames={ledgerNames} value={gst} onChange={setGst} />

          <div className="rounded-lg border bg-background px-4 py-3 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-medium">Deduct TDS</h4>
                <p className="text-xs text-muted-foreground">Apply Tax Deducted at Source</p>
              </div>
              <input 
                type="checkbox" 
                className="size-4" 
                checked={enableTds} 
                onChange={(e) => setEnableTds(e.target.checked)} 
              />
            </div>
            {enableTds && (
              <div className="grid gap-4 sm:grid-cols-3 pt-2 border-t">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Section</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. 194J"
                    value={tdsSection}
                    onChange={(e) => setTdsSection(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">TDS ledger</label>
                  <input
                    className={inputCls}
                    list="expense-ledger-options"
                    value={tdsLedger}
                    onChange={(e) => setTdsLedger(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Amount deducted</label>
                  <input
                    className={`${inputCls} text-right tabular-nums`}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={tdsAmountStr}
                    onChange={(e) => setTdsAmountStr(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-muted/40 px-4 py-2.5 text-sm">
            {gst.rate > 0 && (
              <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                <span>Expense {formatCurrency(base)}</span>
                <span>GST {formatCurrency(gstAmount)}</span>
              </div>
            )}
            {enableTds && tdsAmount > 0 && (
              <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                <span>TDS Deducted</span>
                <span className="text-destructive">-{formatCurrency(tdsAmount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1 border-t">
              <span className="text-muted-foreground">Total paid</span>
              <span className="font-semibold tabular-nums">{formatCurrency(total)}</span>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button onClick={submit} disabled={!canSubmit}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Record expense
          </Button>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-base">Recent payments</CardTitle>
          <CardDescription>Payments you queued.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 p-3">
          {recentCommands.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing recorded yet.
            </p>
          ) : (
            recentCommands.map((c) => {
              const p = c.payload as WriteVoucherPayload;
              const amt = (p.lines || [])
                .filter((l) => l.drCr === "cr")
                .reduce((s, l) => s + l.amount, 0);
              return (
                <div key={c.id} className="rounded-lg border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">
                      {p.narration || "Payment"}
                    </span>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {p.date} · {formatCurrency(amt)}
                    </span>
                    <span>{formatRelativeTime(c.createdAt)}</span>
                  </div>
                  {c.status === "failed" && c.lastError && (
                    <p className="mt-1 text-xs text-destructive">{c.lastError}</p>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "applied")
    return (
      <Badge variant="success" className="gap-1">
        <CheckCircle2 className="size-3" /> Posted
      </Badge>
    );
  if (status === "failed")
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="size-3" /> Failed
      </Badge>
    );
  return (
    <Badge variant="secondary" className="gap-1">
      <Clock className="size-3" /> Pending
    </Badge>
  );
}
