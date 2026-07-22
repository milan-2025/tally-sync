"use client";

import { useState } from "react";
import type { OutstandingView } from "@tally-sync/shared";
import { ArrowDownLeft, ArrowUpRight, Search, Wallet } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/empty-state";
import { formatCurrency, cn } from "@/lib/utils";

function List({
  rows,
  tone,
}: {
  rows: OutstandingView[];
  tone: "receivable" | "payable";
}) {
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Wallet}
        title={`No ${tone === "receivable" ? "receivables" : "payables"}`}
        description="Balances will appear here once synced from Tally."
      />
    );
  }

  const total = rows.reduce((s, r) => s + Math.abs(r.amount), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-lg bg-muted/60 px-4 py-3">
        <span className="text-sm text-muted-foreground">
          Total {tone === "receivable" ? "receivable" : "payable"}
        </span>
        <span
          className={cn(
            "text-lg font-semibold tabular-nums",
            tone === "receivable" ? "text-success" : "text-destructive"
          )}
        >
          {formatCurrency(total)}
        </span>
      </div>
      <Card className="divide-y p-0 overflow-hidden">
        {rows.map((r) => (
          <div
            key={r.tallyGuid}
            className="flex items-center gap-3 px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{r.name}</div>
              <div className="truncate text-xs text-muted-foreground">
                {r.parent}
              </div>
            </div>
            <div
              className={cn(
                "shrink-0 font-medium tabular-nums",
                tone === "receivable" ? "text-success" : "text-destructive"
              )}
            >
              {formatCurrency(Math.abs(r.amount))}
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}

export function OutstandingsView({
  receivables,
  payables,
}: {
  receivables: OutstandingView[];
  payables: OutstandingView[];
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const match = (r: OutstandingView) =>
    !needle ||
    r.name.toLowerCase().includes(needle) ||
    r.parent.toLowerCase().includes(needle);

  return (
    <Tabs defaultValue="receivable">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="receivable">
            <ArrowDownLeft className="size-4" />
            Receivables
          </TabsTrigger>
          <TabsTrigger value="payable">
            <ArrowUpRight className="size-4" />
            Payables
          </TabsTrigger>
        </TabsList>
        <div className="relative w-full sm:max-w-xs no-print">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search party…"
            className="pl-9"
            aria-label="Search parties"
          />
        </div>
      </div>
      <TabsContent value="receivable" className="mt-4">
        <List rows={receivables.filter(match)} tone="receivable" />
      </TabsContent>
      <TabsContent value="payable" className="mt-4">
        <List rows={payables.filter(match)} tone="payable" />
      </TabsContent>
    </Tabs>
  );
}
