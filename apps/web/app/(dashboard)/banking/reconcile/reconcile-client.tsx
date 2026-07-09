"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Check, CheckCircle2, Link2, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { submitReconciliation } from "./actions";

type StatementRow = {
  _id: string;
  date: string;
  description: string;
  refNumber: string;
  withdrawal: number;
  deposit: number;
};

type VoucherRow = {
  _id: string;
  date: string;
  voucherType: string;
  voucherNumber: string;
  partyName: string;
  amount: number;
  instrumentNumber: string;
  narration: string;
};

export function ReconcileClient({
  ledger,
  statementRows,
  vouchers
}: {
  ledger: string;
  statementRows: StatementRow[];
  vouchers: VoucherRow[];
}) {
  const [search, setSearch] = useState("");
  const [selectedStatementId, setSelectedStatementId] = useState<string | null>(null);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  
  const [matches, setMatches] = useState<{ statementId: string; voucherId: string; bankersDate: string }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingRows = statementRows.filter(r => !matches.some(m => m.statementId === r._id));
  const pendingVouchers = vouchers.filter(v => !matches.some(m => m.voucherId === v._id));

  // Filter vouchers based on search
  const filteredVouchers = pendingVouchers.filter(v => 
    v.partyName.toLowerCase().includes(search.toLowerCase()) ||
    v.voucherNumber.toLowerCase().includes(search.toLowerCase()) ||
    v.amount.toString().includes(search)
  );

  const selectedRow = pendingRows.find(r => r._id === selectedStatementId);
  const selectedVoucher = pendingVouchers.find(v => v._id === selectedVoucherId);

  const canMatch = selectedRow && selectedVoucher;

  function handleMatch() {
    if (!selectedRow || !selectedVoucher) return;
    
    // In Tally, Bank Amount: Dr (positive) = Deposit, Cr (negative) = Withdrawal
    // Wait, in our VoucherEntry, amount > 0 is Dr (Receipt to Bank), amount < 0 is Cr (Payment from Bank)
    
    setMatches([...matches, {
      statementId: selectedRow._id,
      voucherId: selectedVoucher._id,
      bankersDate: selectedRow.date.slice(0, 10)
    }]);
    
    setSelectedStatementId(null);
    setSelectedVoucherId(null);
  }

  function handleUnmatch(idx: number) {
    const newMatches = [...matches];
    newMatches.splice(idx, 1);
    setMatches(newMatches);
  }

  async function handleSubmit() {
    if (matches.length === 0) return;
    setSubmitting(true);
    setError(null);
    
    const result = await submitReconciliation(ledger, matches);
    setSubmitting(false);
    
    if (result.error) {
      setError(result.error);
    } else {
      setMatches([]);
    }
  }

  return (
    <div className="space-y-6">
      {matches.length > 0 && (
        <Card className="border-primary/50 bg-primary/5">
          <CardHeader className="py-4">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-lg flex items-center gap-2">
                  <CheckCircle2 className="size-5 text-primary" />
                  Ready to Reconcile ({matches.length})
                </CardTitle>
                <CardDescription>Review matched pairs before submitting to Tally.</CardDescription>
              </div>
              <Button onClick={handleSubmit} disabled={submitting}>
                {submitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Check className="mr-2 size-4" />}
                Submit to Tally
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 pb-4">
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="max-h-[200px] overflow-auto rounded-md border bg-background">
              {matches.map((m, i) => {
                const sRow = statementRows.find(r => r._id === m.statementId);
                const vRow = vouchers.find(v => v._id === m.voucherId);
                if (!sRow || !vRow) return null;
                return (
                  <div key={i} className="flex items-center justify-between p-3 text-sm border-b last:border-0 hover:bg-muted/50">
                    <div className="flex-1 truncate">
                      <span className="font-medium">{format(new Date(sRow.date), "MMM d, yyyy")}</span>
                      <span className="mx-2 text-muted-foreground">•</span>
                      {sRow.description} 
                      <span className="ml-2 font-medium">
                        (₹{sRow.deposit > 0 ? sRow.deposit : sRow.withdrawal})
                      </span>
                    </div>
                    <Link2 className="size-4 text-muted-foreground mx-4 shrink-0" />
                    <div className="flex-1 truncate text-right">
                      <span className="font-medium">{vRow.voucherNumber}</span>
                      <span className="mx-2 text-muted-foreground">•</span>
                      {vRow.partyName}
                      <span className="ml-2 font-medium">
                        (₹{Math.abs(vRow.amount)})
                      </span>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => handleUnmatch(i)} className="ml-4 h-8 px-2 text-muted-foreground hover:text-destructive">
                      Undo
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        {/* Left Side: Bank Statement Rows */}
        <Card className="h-[600px] flex flex-col">
          <CardHeader className="py-4 border-b">
            <CardTitle className="text-base">Bank Statement</CardTitle>
            <CardDescription>{pendingRows.length} unreconciled transactions</CardDescription>
          </CardHeader>
          <div className="flex-1 overflow-auto p-0">
            <div className="divide-y">
              {pendingRows.map(row => {
                const isSelected = selectedStatementId === row._id;
                const isDeposit = row.deposit > 0;
                const amount = isDeposit ? row.deposit : row.withdrawal;
                
                return (
                  <div 
                    key={row._id}
                    onClick={() => setSelectedStatementId(isSelected ? null : row._id)}
                    className={`p-3 cursor-pointer transition-colors hover:bg-muted/50 ${isSelected ? "bg-primary/10 border-l-2 border-primary" : "border-l-2 border-transparent"}`}
                  >
                    <div className="flex justify-between items-start mb-1">
                      <div className="text-sm font-medium">{format(new Date(row.date), "dd MMM yyyy")}</div>
                      <div className={`text-sm font-bold ${isDeposit ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
                        {isDeposit ? "+" : "-"} ₹{amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground line-clamp-2" title={row.description}>
                      {row.description}
                    </div>
                  </div>
                );
              })}
              {pendingRows.length === 0 && (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  No pending bank statement rows.
                </div>
              )}
            </div>
          </div>
        </Card>

        {/* Right Side: Tally Vouchers */}
        <Card className="h-[600px] flex flex-col">
          <CardHeader className="py-4 border-b space-y-3">
            <div className="flex justify-between items-center">
              <div>
                <CardTitle className="text-base">Tally Vouchers</CardTitle>
                <CardDescription>{pendingVouchers.length} unreconciled vouchers</CardDescription>
              </div>
              <Button 
                onClick={handleMatch} 
                disabled={!canMatch}
                size="sm"
                className="transition-all"
              >
                Match Selected
              </Button>
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder="Search party, voucher no, amount..."
                className="pl-9 bg-muted/50"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </CardHeader>
          <div className="flex-1 overflow-auto p-0">
            <div className="divide-y">
              {filteredVouchers.map(v => {
                const isSelected = selectedVoucherId === v._id;
                // amount > 0 => Dr (Receipt to Bank => Deposit)
                // amount < 0 => Cr (Payment from Bank => Withdrawal)
                const isReceipt = v.amount > 0;
                
                return (
                  <div 
                    key={v._id}
                    onClick={() => setSelectedVoucherId(isSelected ? null : v._id)}
                    className={`p-3 cursor-pointer transition-colors hover:bg-muted/50 ${isSelected ? "bg-primary/10 border-l-2 border-primary" : "border-l-2 border-transparent"}`}
                  >
                    <div className="flex justify-between items-start mb-1">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px] uppercase">{v.voucherType}</Badge>
                        <span className="text-sm font-medium">{v.partyName}</span>
                      </div>
                      <div className={`text-sm font-bold ${isReceipt ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
                        {isReceipt ? "+" : "-"} ₹{Math.abs(v.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div className="flex justify-between items-center mt-2 text-xs text-muted-foreground">
                      <span>No: {v.voucherNumber}</span>
                      <span>Date: {format(new Date(v.date), "dd MMM yyyy")}</span>
                    </div>
                    {v.instrumentNumber && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        Inst: {v.instrumentNumber}
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredVouchers.length === 0 && (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  No matching vouchers found.
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
