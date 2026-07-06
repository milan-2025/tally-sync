import type { CompanyDTO, LedgerDTO, VoucherDTO } from "@tally-sync/shared";

/**
 * XML → clean JSON DTOs. Tally's XML is loosely typed (numbers arrive as
 * strings, "Cr" balances are negative, single vs. array depending on count),
 * so every accessor here is defensive.
 */

/**
 * Unwrap a fast-xml-parser value. TallyPrime tags carry a TYPE attribute, so a
 * value like `<ALTERID TYPE="Number">212</ALTERID>` parses to
 * `{ "#text": 212, "@_TYPE": "Number" }`. We pull out `#text`; an element with
 * only an attribute (e.g. an empty `<CLOSINGBALANCE TYPE="Amount"/>`) has no
 * `#text`, so it reads as empty.
 */
function unwrap(raw: unknown): unknown {
  if (raw != null && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    return "#text" in obj ? obj["#text"] : undefined;
  }
  return raw;
}

/** Coerce Tally's numeric values to a number. Handles "1,234.50 Cr" etc. */
export function toNumber(raw: unknown): number {
  raw = unwrap(raw);
  if (typeof raw === "number") return raw;
  if (raw == null) return 0;
  const s = String(raw).trim();
  if (!s) return 0;
  const isCr = /cr/i.test(s);
  const cleaned = s.replace(/[^0-9.\-]/g, "");
  const n = Number(cleaned);
  if (Number.isNaN(n)) return 0;
  // In Tally, a positive closing balance is Dr and negative is Cr. Some exports
  // already carry the sign; only flip when an explicit "Cr" suffix is present
  // and the number wasn't already negative.
  return isCr && n > 0 ? -n : n;
}

export function toText(raw: unknown): string {
  raw = unwrap(raw);
  if (raw == null) return "";
  return String(raw).trim();
}

/** Ensure a value that may be a single object or an array is always an array. */
export function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

export function transformCompanies(raw: any[]): CompanyDTO[] {
  return raw
    .map((c) => ({
      guid: toText(c?.GUID),
      name: toText(c?.["@_NAME"] ?? c?.NAME),
      startingFrom: toText(c?.STARTINGFROM) || undefined,
    }))
    .filter((c) => c.guid && c.name);
}

export function transformLedgers(raw: any[]): LedgerDTO[] {
  return raw
    .map((l) => ({
      tallyGuid: toText(l?.GUID),
      name: toText(l?.["@_NAME"] ?? l?.NAME),
      parent: toText(l?.PARENT),
      closingBalance: toNumber(l?.CLOSINGBALANCE),
      openingBalance: toNumber(l?.OPENINGBALANCE),
      alterId: toNumber(l?.ALTERID),
    }))
    .filter((l) => l.tallyGuid && l.name);
}

/** Tally dates arrive as YYYYMMDD; convert to ISO yyyy-mm-dd. */
export function tallyDateToISO(raw: unknown): string {
  const s = toText(raw);
  const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime())
    ? new Date().toISOString().slice(0, 10)
    : d.toISOString().slice(0, 10);
}

export function transformVouchers(raw: any[]): VoucherDTO[] {
  return raw
    .map((v) => ({
      tallyGuid: toText(v?.GUID),
      date: tallyDateToISO(v?.DATE),
      voucherType: toText(v?.VOUCHERTYPENAME ?? v?.["@_VCHTYPE"]),
      voucherNumber: toText(v?.VOUCHERNUMBER),
      partyName: toText(v?.PARTYLEDGERNAME ?? v?.PARTYNAME),
      amount: Math.abs(toNumber(v?.AMOUNT)),
      narration: toText(v?.NARRATION),
      alterId: toNumber(v?.ALTERID),
    }))
    .filter((v) => v.tallyGuid);
}
