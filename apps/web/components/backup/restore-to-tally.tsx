"use client";

import { useState } from "react";
import { UploadCloud, Loader2, CheckCircle2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

interface RestoreResult {
  ledgers: number;
  vouchers: number;
  skipped: number;
  reconciled: boolean;
  reconcileReason?: string;
}

export function RestoreToTally({ companyName }: { companyName: string }) {
  const [status, setStatus] = useState<"idle" | "running" | "done" | "error">("idle");
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    const ok = window.confirm(
      `This recreates ALL synced masters and vouchers in the Tally company ` +
        `"${companyName}" through the connector.\n\n` +
        `Run it only against an EMPTY / freshly-created company — otherwise you'll ` +
        `get duplicate vouchers.\n\nContinue?`
    );
    if (!ok) return;

    setStatus("running");
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/commands/restore", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not queue the backup.");
      setResult(data as RestoreResult);
      setStatus("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setStatus("error");
    }
  }

  return (
    <div className="space-y-4">
      {status === "done" && result ? (
        <div className="space-y-3">
          <div className="flex items-start gap-3 rounded-lg border border-success/20 bg-success/5 p-4">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
            <div className="space-y-1 text-sm">
              <p className="font-medium text-success">Backup queued</p>
              <p className="text-muted-foreground">
                {result.ledgers} ledger(s) and {result.vouchers} voucher(s) queued for{" "}
                <strong>{companyName}</strong>
                {result.skipped > 0 ? ` (${result.skipped} skipped)` : ""}. The connector
                will apply them into Tally over the next few sync cycles — masters first,
                then vouchers.
              </p>
            </div>
          </div>

          {!result.reconciled && (
            <div className="flex items-start gap-3 rounded-lg border border-amber-500/20 bg-amber-500/10 p-4">
              <TriangleAlert className="mt-0.5 size-5 shrink-0 text-amber-600" />
              <div className="space-y-1 text-xs">
                <p className="font-medium text-amber-800 dark:text-amber-500">
                  Synced data doesn&apos;t fully reconcile with Tally
                </p>
                <p className="text-amber-700/80 dark:text-amber-500/80">
                  {result.reconcileReason ??
                    "Some balances didn't match Tally."}{" "}
                  The restored book may be incomplete — run a Resync from the Connectors
                  page first for a cleaner backup.
                </p>
              </div>
            </div>
          )}

          <Button variant="outline" onClick={() => setStatus("idle")}>
            Done
          </Button>
        </div>
      ) : (
        <>
          {status === "error" && error && (
            <div className="flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" />
              <p>{error}</p>
            </div>
          )}
          <Button className="w-full" onClick={run} disabled={status === "running"}>
            {status === "running" ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" /> Queuing…
              </>
            ) : (
              <>
                <UploadCloud className="mr-2 size-4" /> Back up to Tally
              </>
            )}
          </Button>
        </>
      )}
    </div>
  );
}
