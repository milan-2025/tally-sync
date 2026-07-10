"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Lock, LockOpen } from "lucide-react";
import type { FinancialYearView } from "@/lib/repo/financial-years";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export function FyManager({ years }: { years: FinancialYearView[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(url: string, body?: unknown) {
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) {
      router.refresh();
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Something went wrong.");
    }
    setBusy(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Numbering restarts each year. Closing a year blocks new postings dated
          within it.
        </p>
        <Button
          size="sm"
          disabled={busy !== null}
          onClick={() => {
            setBusy("create");
            call("/api/financial-years/create");
          }}
        >
          {busy === "create" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Plus className="size-4" />
          )}
          Create next year
        </Button>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="divide-y rounded-lg border">
        {years.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            No financial years yet.
          </p>
        ) : (
          years.map((y) => (
            <div key={y.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">FY {y.label}</span>
                  <Badge variant={y.status === "open" ? "success" : "secondary"}>
                    {y.status === "open" ? "Open" : "Closed"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {y.startDate} → {y.endDate}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setBusy(y.id);
                  call("/api/financial-years/status", {
                    label: y.label,
                    status: y.status === "open" ? "closed" : "open",
                  });
                }}
              >
                {busy === y.id ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : y.status === "open" ? (
                  <Lock className="size-4" />
                ) : (
                  <LockOpen className="size-4" />
                )}
                {y.status === "open" ? "Close" : "Reopen"}
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
