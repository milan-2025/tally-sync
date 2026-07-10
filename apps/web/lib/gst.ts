/**
 * GST computation for invoices. The app computes the tax and adds explicit
 * CGST/SGST (intra-state) or IGST (inter-state) ledger lines to the voucher —
 * Tally accepts these as normal ledger entries. Verified against a GST company.
 */

export interface GstConfig {
  rate: number; // 0, 5, 12, 18, 28 …
  interstate: boolean; // true → IGST, false → CGST + SGST
  cgst: string; // ledger names
  sgst: string;
  igst: string;
  hsnCode?: string;
}

export const GST_RATES = [0, 5, 12, 18, 28];

export const DEFAULT_GST: GstConfig = {
  rate: 0,
  interstate: false,
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  hsnCode: "",
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface GstTaxLine {
  ledgerName: string;
  amount: number;
}

/** Tax lines for a taxable subtotal. Empty when rate is 0 or subtotal ≤ 0. */
export function gstTaxLines(taxable: number, g: GstConfig): GstTaxLine[] {
  if (!g.rate || taxable <= 0) return [];
  if (g.interstate) {
    return [{ ledgerName: g.igst.trim() || "IGST", amount: r2((taxable * g.rate) / 100) }];
  }
  const half = r2((taxable * g.rate) / 200);
  return [
    { ledgerName: g.cgst.trim() || "CGST", amount: half },
    { ledgerName: g.sgst.trim() || "SGST", amount: half },
  ];
}

export function gstTotal(taxable: number, g: GstConfig): number {
  return r2(taxable + gstTaxLines(taxable, g).reduce((s, l) => s + l.amount, 0));
}
