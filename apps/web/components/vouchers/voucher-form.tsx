"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Loader2, CheckCircle2, XCircle, Clock } from "lucide-react";
import type { VoucherKind, WriteVoucherPayload } from "@tally-sync/shared";
import type { CommandView } from "@/lib/repo/commands";
import { cn, formatRelativeTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

const KINDS: VoucherKind[] = [
  "Payment",
  "Receipt",
  "Contra",
  "Journal",
  "Debit Note",
  "Credit Note",
];
const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

interface Line {
  ledgerName: string;
  drCr: "dr" | "cr";
  amount: string; // kept as string for the input; parsed on submit
  showBankDetails?: boolean;
  instrumentNumber?: string;
  instrumentDate?: string;
  transactionType?: string;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function VoucherForm({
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
  const [kind, setKind] = useState<VoucherKind>("Payment");
  const [date, setDate] = useState(today());
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState<Line[]>([
    { ledgerName: "", drCr: "dr", amount: "", transactionType: "Cheque/DD" },
    { ledgerName: "", drCr: "cr", amount: "", transactionType: "Cheque/DD" },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const num = (s: string) => {
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };
  const totalDr = lines
    .filter((l) => l.drCr === "dr")
    .reduce((s, l) => s + num(l.amount), 0);
  const totalCr = lines
    .filter((l) => l.drCr === "cr")
    .reduce((s, l) => s + num(l.amount), 0);
  const balanced = Math.round((totalDr - totalCr) * 100) === 0 && totalDr > 0;
  const complete = lines.every((l) => l.ledgerName.trim() && num(l.amount) > 0);
  const canSubmit = !!companyGuid && balanced && complete && !busy;

  function setLine(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }
  function addLine() {
    setLines((ls) => [...ls, { ledgerName: "", drCr: "dr", amount: "" }]);
  }
  function removeLine(i: number) {
    setLines((ls) => (ls.length > 2 ? ls.filter((_, j) => j !== i) : ls));
  }

  async function submit() {
    if (!companyGuid) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/commands/vouchers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyGuid,
        payload: {
          voucherKind: kind,
          date,
          narration: narration.trim() || undefined,
          lines: lines.map((l) => {
            const amount = num(l.amount);
            return {
              ledgerName: l.ledgerName.trim(),
              drCr: l.drCr,
              amount,
              ...(l.showBankDetails && l.instrumentNumber ? {
                bankAllocations: [{
                  date,
                  instrumentDate: l.instrumentDate || date,
                  instrumentNumber: l.instrumentNumber,
                  transactionType: l.transactionType || "Cheque/DD",
                  amount
                }]
              } : {})
            };
          }),
        },
      }),
    });
    setBusy(false);
    if (res.ok) {
      setLines([
        { ledgerName: "", drCr: "dr", amount: "" },
        { ledgerName: "", drCr: "cr", amount: "" },
      ]);
      setNarration("");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not queue the voucher.");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <Card>
        <CardHeader>
          <CardTitle>New voucher</CardTitle>
          <CardDescription>
            {companyName
              ? `Queued for ${companyName}. Posts to Tally when the connector is online.`
              : "No active company — pair and sync a connector first."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Type</label>
              <select
                className={inputCls}
                value={kind}
                onChange={(e) => setKind(e.target.value as VoucherKind)}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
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
            <div className="space-y-1.5 sm:col-span-1">
              <label className="text-sm font-medium">Narration</label>
              <input
                className={inputCls}
                placeholder="Optional"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
              />
            </div>
          </div>

          <datalist id="ledger-options">
            {ledgerNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>

          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_5.5rem_7rem_2rem] items-center gap-2 text-xs font-medium text-muted-foreground">
              <span>Ledger</span>
              <span>Dr / Cr</span>
              <span className="text-right">Amount</span>
              <span />
            </div>
            {lines.map((l, i) => (
              <div key={i} className="space-y-2">
                <div className="grid grid-cols-[1fr_5.5rem_7rem_2rem] items-center gap-2">
                  <input
                    className={inputCls}
                    list="ledger-options"
                    placeholder="Ledger name"
                    value={l.ledgerName}
                    onChange={(e) => setLine(i, { ledgerName: e.target.value })}
                  />
                  <select
                    className={inputCls}
                    value={l.drCr}
                    onChange={(e) =>
                      setLine(i, { drCr: e.target.value as "dr" | "cr" })
                    }
                  >
                    <option value="dr">Dr</option>
                    <option value="cr">Cr</option>
                  </select>
                  <input
                    className={cn(inputCls, "text-right tabular-nums")}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={l.amount}
                    onChange={(e) => setLine(i, { amount: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() => removeLine(i)}
                    disabled={lines.length <= 2}
                    className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent disabled:opacity-30"
                    aria-label="Remove line"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                
                {/* Bank Details Toggle & Fields */}
                {(kind === "Payment" || kind === "Receipt" || kind === "Contra") && (
                  <div className="pl-2">
                    <label className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
                      <input 
                        type="checkbox" 
                        checked={!!l.showBankDetails}
                        onChange={(e) => setLine(i, { showBankDetails: e.target.checked })}
                        className="rounded border-input"
                      />
                      Add Bank / Cheque Details
                    </label>
                    
                    {l.showBankDetails && (
                      <div className="grid gap-3 sm:grid-cols-3 pl-6 border-l-2 border-muted pb-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-medium uppercase text-muted-foreground">Type</label>
                          <select
                            className={cn(inputCls, "py-1.5 text-xs")}
                            value={l.transactionType || "Cheque/DD"}
                            onChange={(e) => setLine(i, { transactionType: e.target.value })}
                          >
                            <option value="Cheque/DD">Cheque / DD</option>
                            <option value="e-Fund Transfer">e-Fund Transfer (NEFT/RTGS)</option>
                            <option value="UPI">UPI</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-medium uppercase text-muted-foreground">Inst. No</label>
                          <input
                            className={cn(inputCls, "py-1.5 text-xs")}
                            placeholder="Cheque / Ref No"
                            value={l.instrumentNumber || ""}
                            onChange={(e) => setLine(i, { instrumentNumber: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-medium uppercase text-muted-foreground">Inst. Date</label>
                          <input
                            type="date"
                            className={cn(inputCls, "py-1.5 text-xs")}
                            value={l.instrumentDate || date}
                            onChange={(e) => setLine(i, { instrumentDate: e.target.value })}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={addLine} className="mt-1">
              <Plus className="size-4" /> Add line
            </Button>
          </div>

          <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-4 py-2.5 text-sm">
            <span className="text-muted-foreground">
              Dr <span className="font-medium tabular-nums text-foreground">{totalDr.toFixed(2)}</span>
              {"   ·   "}
              Cr <span className="font-medium tabular-nums text-foreground">{totalCr.toFixed(2)}</span>
            </span>
            <Badge variant={balanced ? "success" : "secondary"}>
              {balanced ? "Balanced" : "Not balanced"}
            </Badge>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button onClick={submit} disabled={!canSubmit} className="w-full sm:w-auto">
            {busy && <Loader2 className="size-4 animate-spin" />}
            Queue voucher
          </Button>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-base">Recent entries</CardTitle>
          <CardDescription>Status of vouchers you queued.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 p-3">
          {recentCommands.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing queued yet.
            </p>
          ) : (
            recentCommands.map((c) => {
              const p = c.payload as WriteVoucherPayload;
              const amt = (p.lines || [])
                .filter((l) => l.drCr === "dr")
                .reduce((s, l) => s + l.amount, 0);
              return (
                <div key={c.id} className="rounded-lg border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{p.voucherKind}</span>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {p.date} · ₹{amt.toFixed(2)}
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
