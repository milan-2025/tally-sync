"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, CheckCircle2, XCircle, Clock } from "lucide-react";
import type { MasterKind, WriteLedgerPayload } from "@tally-sync/shared";
import type { CommandView } from "@/lib/repo/commands";
import { formatRelativeTime } from "@/lib/utils";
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

// Each master is a Tally ledger under a fixed group. "ledger" lets the user pick.
const PRESETS: Record<
  MasterKind,
  { label: string; parent: string; billwise: boolean; groupEditable: boolean }
> = {
  customer: { label: "Customer", parent: "Sundry Debtors", billwise: true, groupEditable: false },
  supplier: { label: "Supplier", parent: "Sundry Creditors", billwise: true, groupEditable: false },
  bank: { label: "Bank", parent: "Bank Accounts", billwise: false, groupEditable: false },
  expense: { label: "Expense Head", parent: "Indirect Expenses", billwise: false, groupEditable: false },
  ledger: { label: "Other ledger", parent: "", billwise: false, groupEditable: true },
};
const KINDS = Object.keys(PRESETS) as MasterKind[];

// The six nominal (P&L) primary groups — verified live against Tally to never
// carry an opening balance — plus Tally's alias names. Anything else (incl. the
// deceptively-named "Misc. Expenses (ASSET)") does carry one, so we only hide
// the field for a group we're 100% sure about.
const NOMINAL_GROUPS = new Set(
  [
    "Direct Expenses",
    "Expenses (Direct)",
    "Indirect Expenses",
    "Expenses (Indirect)",
    "Direct Incomes",
    "Income (Direct)",
    "Indirect Incomes",
    "Income (Indirect)",
    "Sales Accounts",
    "Purchase Accounts",
  ].map((g) => g.toLowerCase())
);

export function MasterForm({
  companyGuid,
  companyName,
  groupOptions,
  nominalGroups,
  recentCommands,
}: {
  companyGuid: string | null;
  companyName: string | null;
  groupOptions: string[];
  /** Groups (incl. custom sub-groups) that are nominal/P&L — from synced groups. */
  nominalGroups: string[];
  recentCommands: CommandView[];
}) {
  const router = useRouter();
  const [kind, setKind] = useState<MasterKind>("customer");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [openingAmount, setOpeningAmount] = useState("");
  const [openingDrCr, setOpeningDrCr] = useState<"dr" | "cr">("dr");
  const [pan, setPan] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = PRESETS[kind];
  const parent = preset.groupEditable ? group.trim() : preset.parent;
  const canSubmit = !!companyGuid && !!name.trim() && !!parent && !busy;
  // Nominal (P&L) groups can't carry an opening balance. Merge the standard set
  // with the company's actual nominal groups (covers custom sub-groups).
  const nominalSet = new Set([
    ...NOMINAL_GROUPS,
    ...nominalGroups.map((g) => g.toLowerCase()),
  ]);
  const showOpeningBalance = !!parent && !nominalSet.has(parent.toLowerCase());

  async function submit() {
    if (!companyGuid) return;
    setBusy(true);
    setError(null);
    const amt = Number(openingAmount);
    const openingBalance =
      Number.isFinite(amt) && amt > 0
        ? openingDrCr === "cr"
          ? -amt
          : amt
        : undefined;

    const payload: WriteLedgerPayload = {
      masterKind: kind,
      name: name.trim(),
      parent,
      billwise: preset.billwise,
      openingBalance,
      pan: pan.trim() || undefined,
    };
    const res = await fetch("/api/commands/ledgers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyGuid, payload }),
    });
    setBusy(false);
    if (res.ok) {
      setName("");
      setGroup("");
      setOpeningAmount("");
      setPan("");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not queue the master.");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <Card>
        <CardHeader>
          <CardTitle>New master</CardTitle>
          <CardDescription>
            {companyName
              ? `Created in ${companyName} when the connector is online.`
              : "No active company — pair and sync a connector first."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Type</label>
              <select
                className={inputCls}
                value={kind}
                onChange={(e) => setKind(e.target.value as MasterKind)}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {PRESETS[k].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Name</label>
              <input
                className={inputCls}
                placeholder="e.g. Acme Traders"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Group</label>
              {preset.groupEditable ? (
                <select
                  className={inputCls}
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                >
                  <option value="">Select a group…</option>
                  {groupOptions.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  {preset.parent}
                  {preset.billwise ? " · bill-wise" : ""}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">PAN / IT Number <span className="text-muted-foreground font-normal">(optional)</span></label>
              <input
                className={inputCls}
                placeholder="ABCDE1234F"
                value={pan}
                onChange={(e) => setPan(e.target.value.toUpperCase())}
                maxLength={10}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {showOpeningBalance && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium">
                  Opening balance{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <div className="flex gap-2">
                  <select
                    className={`${inputCls} w-20`}
                    value={openingDrCr}
                    onChange={(e) =>
                      setOpeningDrCr(e.target.value as "dr" | "cr")
                    }
                  >
                    <option value="dr">Dr</option>
                    <option value="cr">Cr</option>
                  </select>
                  <input
                    className={`${inputCls} text-right tabular-nums`}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={openingAmount}
                    onChange={(e) => setOpeningAmount(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button onClick={submit} disabled={!canSubmit}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Create master
          </Button>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-base">Recent masters</CardTitle>
          <CardDescription>Status of masters you created.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 p-3">
          {recentCommands.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing created yet.
            </p>
          ) : (
            recentCommands.map((c) => {
              const p = c.payload as WriteLedgerPayload;
              return (
                <div key={c.id} className="rounded-lg border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{p.name}</span>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-xs text-muted-foreground">
                    <span className="truncate">{p.parent}</span>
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
        <CheckCircle2 className="size-3" /> Created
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
