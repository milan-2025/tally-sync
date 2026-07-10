"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Loader2, CheckCircle2 } from "lucide-react";
import type { WriteVoucherPayload, OutstandingView, LedgerView } from "@tally-sync/shared";
import type { RecentVoucher } from "@/lib/repo/reports";
import { cn, formatCurrency } from "@/lib/utils";
import { GstSection } from "@/components/gst-section";
import { DEFAULT_GST, gstTaxLines } from "@/lib/gst";
import { ItemLines, EMPTY_ITEM, rowAmount, type ItemRow } from "@/components/item-lines";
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

interface Line {
  ledger: string;
  amount: string;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function SalesForm({
  companyGuid,
  companyName,
  customers,
  ledgerNames,
  ledgers,
  customerOutstanding,
  recentVouchers,
}: {
  companyGuid: string | null;
  companyName: string | null;
  customers: string[];
  ledgerNames: string[];
  ledgers: LedgerView[];
  customerOutstanding: OutstandingView[];
  recentVouchers: RecentVoucher[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"invoice" | "return">("invoice");
  const [customer, setCustomer] = useState("");
  const [date, setDate] = useState(today());
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState<Line[]>([{ ledger: "", amount: "" }]);
  const [entryMode, setEntryMode] = useState<"amount" | "item">("amount");
  const [items, setItems] = useState<ItemRow[]>([{ ...EMPTY_ITEM }]);
  const [itemLedger, setItemLedger] = useState("");
  const [itemUnit, setItemUnit] = useState("Pcs");
  const [gst, setGst] = useState(DEFAULT_GST);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const num = (s: string) => {
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };
  const useItems = entryMode === "item" && mode === "invoice";
  const taxable = useItems
    ? items.reduce((s, r) => s + rowAmount(r), 0)
    : lines.reduce((s, l) => s + num(l.amount), 0);
  const taxLines = gstTaxLines(taxable, gst);
  const gstAmount = taxLines.reduce((s, t) => s + t.amount, 0);
  const total = taxable + gstAmount;
  const complete =
    !!customer.trim() &&
    (useItems
      ? items.every((r) => r.stockItem.trim() && rowAmount(r) > 0) &&
        !!itemLedger.trim()
      : lines.every((l) => l.ledger.trim() && num(l.amount) > 0));
  const canSubmit = !!companyGuid && complete && total > 0 && !busy;

  function setLine(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }
  function addLine() {
    setLines((ls) => [...ls, { ledger: "", amount: "" }]);
  }
  function removeLine(i: number) {
    setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls));
  }

  async function submit() {
    if (!companyGuid) return;
    setBusy(true);
    setError(null);
    const isReturn = mode === "return";
    // Sales: lines + GST are credited, customer debited with the grand total.
    // Return (Credit Note): reversed.
    const lineDrCr = (isReturn ? "dr" : "cr") as "dr" | "cr";
    const taxEntries = taxLines.map((t) => ({
      ledgerName: t.ledgerName,
      drCr: lineDrCr,
      amount: t.amount,
    }));
    const party = {
      ledgerName: customer.trim(),
      drCr: (isReturn ? "cr" : "dr") as "dr" | "cr",
      amount: total,
    };
    const partyLedger = ledgers.find((l) => l.name === customer.trim());

    // Compute HSN-grouped tax breakups
    let taxBreakups: WriteVoucherPayload["taxBreakups"] = undefined;
    if (gst.rate > 0 && taxable > 0) {
      if (useItems) {
        // Group items by HSN code
        const hsnMap = new Map<string, number>(); // hsn -> taxableAmount
        for (const r of items) {
          const h = (r.hsnCode?.trim() || gst.hsnCode?.trim() || "").toUpperCase();
          hsnMap.set(h, (hsnMap.get(h) || 0) + rowAmount(r));
        }
        
        taxBreakups = Array.from(hsnMap.entries()).map(([hsn, val]) => {
          const ratio = val / taxable;
          return {
            taxRate: gst.rate,
            taxableValue: val,
            igstAmount: (taxLines.find((t) => t.ledgerName === (gst.igst.trim() || "IGST"))?.amount || 0) * ratio,
            cgstAmount: (taxLines.find((t) => t.ledgerName === (gst.cgst.trim() || "CGST"))?.amount || 0) * ratio,
            sgstAmount: (taxLines.find((t) => t.ledgerName === (gst.sgst.trim() || "SGST"))?.amount || 0) * ratio,
            hsnCode: hsn,
          };
        });
      } else {
        taxBreakups = [{
          taxRate: gst.rate,
          taxableValue: taxable,
          igstAmount: taxLines.find((t) => t.ledgerName === (gst.igst.trim() || "IGST"))?.amount || 0,
          cgstAmount: taxLines.find((t) => t.ledgerName === (gst.cgst.trim() || "CGST"))?.amount || 0,
          sgstAmount: taxLines.find((t) => t.ledgerName === (gst.sgst.trim() || "SGST"))?.amount || 0,
          hsnCode: gst.hsnCode?.trim() || "",
        }];
      }
    }

    const payload: WriteVoucherPayload = useItems
      ? {
          voucherKind: "Sales",
          date,
          narration: narration.trim() || undefined,
          lines: [party, ...taxEntries],
          items: items.map((r) => ({
            stockItem: r.stockItem.trim(),
            quantity: num(r.qty),
            rate: num(r.rate),
            amount: rowAmount(r),
          })),
          itemLedger: itemLedger.trim(),
          unit: itemUnit.trim() || "Pcs",
          taxBreakups,
          partyGstin: partyLedger?.gstin,
          placeOfSupply: partyLedger?.state,
        }
      : {
          voucherKind: isReturn ? "Credit Note" : "Sales",
          date,
          narration: narration.trim() || undefined,
          lines: [
            ...lines.map((l) => ({
              ledgerName: l.ledger.trim(),
              drCr: lineDrCr,
              amount: num(l.amount),
            })),
            ...taxEntries,
            party,
          ],
          taxBreakups,
          partyGstin: partyLedger?.gstin,
          placeOfSupply: partyLedger?.state,
        };
    const res = await fetch("/api/commands/vouchers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyGuid, payload }),
    });
    setBusy(false);
    if (res.ok) {
      setCustomer("");
      setNarration("");
      setLines([{ ledger: "", amount: "" }]);
      setItems([{ ...EMPTY_ITEM }]);
      setItemLedger("");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not post the sale.");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <Card>
        <CardHeader>
          <CardTitle>New sale</CardTitle>
          <CardDescription>
            {companyName
              ? `Posts directly to ${companyName}. Updates customer outstanding.`
              : "No active company — create or import a company first."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="inline-flex rounded-lg border p-0.5 text-sm">
            {(["invoice", "return"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-md px-3 py-1.5 font-medium transition-colors",
                  mode === m
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {m === "invoice" ? "Sales invoice" : "Sales return"}
              </button>
            ))}
          </div>

          <datalist id="customer-options">
            {customers.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <datalist id="sales-ledger-options">
            {ledgerNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-sm font-medium">Customer</label>
              <input
                className={inputCls}
                list="customer-options"
                placeholder="Customer ledger"
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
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

          {mode === "invoice" && (
            <div className="inline-flex rounded-lg border p-0.5 text-xs">
              {(["amount", "item"] as const).map((em) => (
                <button
                  key={em}
                  onClick={() => setEntryMode(em)}
                  className={cn(
                    "rounded-md px-3 py-1 font-medium transition-colors",
                    entryMode === em
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {em === "amount" ? "By amount" : "By item"}
                </button>
              ))}
            </div>
          )}

          {useItems ? (
            <ItemLines
              items={items}
              setItems={setItems}
              ledger={itemLedger}
              setLedger={setItemLedger}
              unit={itemUnit}
              setUnit={setItemUnit}
              ledgerNames={ledgerNames}
              ledgerLabel="Sales ledger"
            />
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_8rem_2rem] items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>Sales / income / tax ledger</span>
                <span className="text-right">Amount</span>
                <span />
              </div>
              {lines.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_8rem_2rem] items-center gap-2">
                  <input
                    className={inputCls}
                    list="sales-ledger-options"
                    placeholder="e.g. Sales Account"
                    value={l.ledger}
                    onChange={(e) => setLine(i, { ledger: e.target.value })}
                  />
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
                    disabled={lines.length <= 1}
                    className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent disabled:opacity-30"
                    aria-label="Remove line"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
              <Button variant="ghost" size="sm" onClick={addLine} className="mt-1">
                <Plus className="size-4" /> Add line
              </Button>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-sm font-medium">Narration</label>
            <input
              className={inputCls}
              placeholder="Optional (e.g. invoice no.)"
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
            />
          </div>

          <GstSection ledgerNames={ledgerNames} value={gst} onChange={setGst} />

          <div className="rounded-lg border bg-muted/40 px-4 py-2.5 text-sm">
            {gst.rate > 0 && (
              <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                <span>Taxable {formatCurrency(taxable)}</span>
                <span>GST {formatCurrency(gstAmount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">
                {mode === "invoice" ? "Receivable from customer" : "Reduce receivable"}
              </span>
              <span className="font-semibold tabular-nums">{formatCurrency(total)}</span>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button onClick={submit} disabled={!canSubmit}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {mode === "invoice" ? "Post sales invoice" : "Post sales return"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-6">
        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="text-base">Customer outstanding</CardTitle>
            <CardDescription>What customers owe you.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 p-3">
            {customerOutstanding.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-muted-foreground">
                Nothing outstanding.
              </p>
            ) : (
              customerOutstanding.slice(0, 6).map((v) => (
                <div
                  key={v.tallyGuid}
                  className="flex items-center justify-between gap-2 rounded-lg px-3 py-1.5"
                >
                  <span className="truncate text-sm">{v.name}</span>
                  <span className="shrink-0 text-sm font-medium tabular-nums text-success">
                    {formatCurrency(Math.abs(v.amount))}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="text-base">Recent sales</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 p-3">
            {recentVouchers.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-muted-foreground">
                Nothing posted yet.
              </p>
            ) : (
              recentVouchers.map((v) => (
                <div key={v.id} className="group flex flex-col rounded-lg border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{v.voucherType}</span>
                    <div className="flex items-center gap-2">
                      <Badge variant="success" className="gap-1">
                        <CheckCircle2 className="size-3" /> Posted
                      </Badge>
                      <button
                        onClick={async () => {
                          if (!confirm(`Are you sure you want to reverse voucher ${v.voucherNumber}? This will create an offsetting journal entry.`)) return;
                          const res = await fetch(`/api/commands/vouchers/${v.id}/reverse`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ companyGuid }),
                          });
                          if (res.ok) {
                            router.refresh();
                          } else {
                            const data = await res.json().catch(() => ({}));
                            alert(data.error || "Failed to reverse voucher.");
                          }
                        }}
                        className="hidden group-hover:flex text-destructive hover:bg-destructive/10 rounded-md p-1 -mr-1 transition-colors"
                        title="Reverse voucher"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="16 1 21 5 16 9"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><polyline points="8 23 3 19 8 15"/></svg>
                      </button>
                    </div>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {v.date} · {formatCurrency(v.amount)}
                    </span>
                    <span>{v.voucherNumber}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
