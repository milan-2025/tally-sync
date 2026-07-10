"use client";

import type { GstConfig } from "@/lib/gst";
import { GST_RATES } from "@/lib/gst";

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/**
 * GST controls for an invoice: rate, intra/inter-state, and the tax ledger
 * names. Parent owns the value so it can compute the tax lines + total.
 */
export function GstSection({
  ledgerNames,
  value,
  onChange,
}: {
  ledgerNames: string[];
  value: GstConfig;
  onChange: (v: GstConfig) => void;
}) {
  const set = (patch: Partial<GstConfig>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <datalist id="gst-ledger-options">
        {ledgerNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-center gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">GST rate</label>
          <select
            className={`${inputCls} w-28`}
            value={value.rate}
            onChange={(e) => set({ rate: Number(e.target.value) })}
          >
            {GST_RATES.map((r) => (
              <option key={r} value={r}>
                {r === 0 ? "No GST" : `${r}%`}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">Default HSN/SAC</label>
          <input
            className={`${inputCls} w-28`}
            placeholder="e.g. 8471"
            value={value.hsnCode || ""}
            onChange={(e) => set({ hsnCode: e.target.value })}
          />
        </div>
        {value.rate > 0 && (
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={value.interstate}
              onChange={(e) => set({ interstate: e.target.checked })}
            />
            Inter-state (IGST)
          </label>
        )}
      </div>

      {value.rate > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {value.interstate ? (
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                IGST ledger
              </label>
              <input
                className={inputCls}
                list="gst-ledger-options"
                value={value.igst}
                onChange={(e) => set({ igst: e.target.value })}
              />
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  CGST ledger
                </label>
                <input
                  className={inputCls}
                  list="gst-ledger-options"
                  value={value.cgst}
                  onChange={(e) => set({ cgst: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  SGST ledger
                </label>
                <input
                  className={inputCls}
                  list="gst-ledger-options"
                  value={value.sgst}
                  onChange={(e) => set({ sgst: e.target.value })}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
