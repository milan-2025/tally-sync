"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

type InventoryKind = "unit" | "stockItem";

export function InventoryForm({
  companyGuid,
  companyName,
  unitOptions,
}: {
  companyGuid: string | null;
  companyName: string | null;
  unitOptions: string[];
}) {
  const router = useRouter();
  const [kind, setKind] = useState<InventoryKind>("unit");
  const [name, setName] = useState("");
  const [formalName, setFormalName] = useState("");
  const [unit, setUnit] = useState("");
  
  const [openingBalance, setOpeningBalance] = useState("");
  const [openingRate, setOpeningRate] = useState("");
  const [hsnCode, setHsnCode] = useState("");
  
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = !!companyGuid && !!name.trim() && !busy && (kind === "stockItem" ? !!unit : true);

  async function submit() {
    if (!companyGuid) return;
    setBusy(true);
    setError(null);

    const isItem = kind === "stockItem";
    const endpoint = isItem ? "/api/commands/inventory/items" : "/api/commands/inventory/units";
    
    let payload: any = { name: name.trim() };
    if (isItem) {
      payload.unit = unit.trim();
      const qty = Number(openingBalance) || 0;
      const rate = Number(openingRate) || 0;
      if (qty > 0) {
        payload.openingBalance = qty;
        payload.openingRate = rate;
        payload.openingValue = qty * rate;
      }
      if (hsnCode.trim()) payload.hsnCode = hsnCode.trim();
    } else {
      payload.formalName = formalName.trim() || undefined;
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyGuid, ...payload }),
    });
    
    setBusy(false);
    if (res.ok) {
      setName("");
      setFormalName("");
      setUnit("");
      setOpeningBalance("");
      setOpeningRate("");
      setHsnCode("");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not create master.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Inventory master</CardTitle>
        <CardDescription>
          {companyName
            ? `Create stock items and units for ${companyName}.`
            : "No active company — create or import a company first."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Type</label>
            <select
              className={inputCls}
              value={kind}
              onChange={(e) => setKind(e.target.value as InventoryKind)}
            >
              <option value="unit">Unit</option>
              <option value="stockItem">Stock Item</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Name</label>
            <input
              className={inputCls}
              placeholder={kind === "unit" ? "e.g. Kgs" : "e.g. Laptop"}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </div>

        {kind === "unit" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Formal Name <span className="text-muted-foreground font-normal">(optional)</span></label>
              <input
                className={inputCls}
                placeholder="e.g. Kilograms"
                value={formalName}
                onChange={(e) => setFormalName(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Unit</label>
                <select
                  className={inputCls}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                >
                  <option value="">Select a unit…</option>
                  {unitOptions.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">HSN/SAC Code <span className="text-muted-foreground font-normal">(optional)</span></label>
                <input
                  className={inputCls}
                  placeholder="e.g. 8471"
                  value={hsnCode}
                  onChange={(e) => setHsnCode(e.target.value)}
                />
              </div>
            </div>
            
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Opening Qty <span className="font-normal text-muted-foreground">(optional)</span></label>
                <input
                  className={`${inputCls} text-right tabular-nums`}
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Opening Rate <span className="font-normal text-muted-foreground">(optional)</span></label>
                <input
                  className={`${inputCls} text-right tabular-nums`}
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0.00"
                  value={openingRate}
                  onChange={(e) => setOpeningRate(e.target.value)}
                />
              </div>
            </div>
          </>
        )}

        {error && (
          <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive font-medium">
            {error}
          </div>
        )}

        <div className="pt-2">
          <Button onClick={submit} disabled={!canSubmit}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create {kind === "unit" ? "Unit" : "Item"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
