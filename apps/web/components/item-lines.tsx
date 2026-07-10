"use client";

import { Plus, Trash2 } from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

export interface ItemRow {
  stockItem: string;
  qty: string;
  rate: string;
  hsnCode?: string;
}

export const EMPTY_ITEM: ItemRow = { stockItem: "", qty: "", rate: "", hsnCode: "" };

export function rowAmount(r: ItemRow): number {
  const q = Number(r.qty);
  const rt = Number(r.rate);
  return Number.isFinite(q) && Number.isFinite(rt) ? q * rt : 0;
}

/**
 * Item (inventory) lines for a Purchase/Sales invoice. Stock item names are typed
 * (we don't sync the item catalogue); a name that doesn't exist in Tally fails
 * with a clear "Stock Item … does not exist" message.
 */
export function ItemLines({
  items,
  setItems,
  ledger,
  setLedger,
  unit,
  setUnit,
  ledgerNames,
  ledgerLabel,
}: {
  items: ItemRow[];
  setItems: (v: ItemRow[]) => void;
  ledger: string;
  setLedger: (v: string) => void;
  unit: string;
  setUnit: (v: string) => void;
  ledgerNames: string[];
  ledgerLabel: string;
}) {
  const setRow = (i: number, patch: Partial<ItemRow>) =>
    setItems(items.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addRow = () => setItems([...items, { ...EMPTY_ITEM }]);
  const removeRow = (i: number) =>
    setItems(items.length > 1 ? items.filter((_, j) => j !== i) : items);

  return (
    <div className="space-y-3">
      <datalist id="item-ledger-options">
        {ledgerNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      <div className="space-y-2">
        <div className="grid grid-cols-[1fr_6rem_4.5rem_5.5rem_6rem_2rem] items-center gap-2 text-xs font-medium text-muted-foreground">
          <span>Stock item</span>
          <span>HSN</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Rate</span>
          <span className="text-right">Amount</span>
          <span />
        </div>
        {items.map((r, i) => (
          <div
            key={i}
            className="grid grid-cols-[1fr_6rem_4.5rem_5.5rem_6rem_2rem] items-center gap-2"
          >
            <input
              className={inputCls}
              placeholder="Item name"
              value={r.stockItem}
              onChange={(e) => setRow(i, { stockItem: e.target.value })}
            />
            <input
              className={cn(inputCls, "px-2")}
              placeholder="HSN"
              value={r.hsnCode || ""}
              onChange={(e) => setRow(i, { hsnCode: e.target.value })}
            />
            <input
              className={cn(inputCls, "px-2 text-right tabular-nums")}
              type="number"
              min="0"
              step="any"
              placeholder="0"
              value={r.qty}
              onChange={(e) => setRow(i, { qty: e.target.value })}
            />
            <input
              className={cn(inputCls, "px-2 text-right tabular-nums")}
              type="number"
              min="0"
              step="any"
              placeholder="0.00"
              value={r.rate}
              onChange={(e) => setRow(i, { rate: e.target.value })}
            />
            <div className="truncate text-right text-sm tabular-nums text-muted-foreground">
              {formatCurrency(rowAmount(r))}
            </div>
            <button
              type="button"
              onClick={() => removeRow(i)}
              disabled={items.length <= 1}
              className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent disabled:opacity-30"
              aria-label="Remove item"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button variant="ghost" size="sm" onClick={addRow} className="mt-1">
          <Plus className="size-4" /> Add item
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
        <div className="space-y-1.5">
          <label className="text-sm font-medium">{ledgerLabel}</label>
          <input
            className={inputCls}
            list="item-ledger-options"
            placeholder="e.g. Purchase Account"
            value={ledger}
            onChange={(e) => setLedger(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Unit</label>
          <input
            className={inputCls}
            placeholder="Pcs"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
        </div>
      </div>
    </div>
  );
}
