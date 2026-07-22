import type {
  CompanyDTO,
  GroupDTO,
  LedgerDTO,
  VoucherDTO,
  VoucherEntry,
  TaxBreakup,
} from "@tally-sync/shared";

/**
 * Version-agnostic parsing of TallyPrime XML.
 *
 * Different TallyPrime versions return the same data in slightly different
 * shapes: a value may be a plain scalar, or wrapped with a TYPE attribute
 * (`{ "#text": 212, "@_TYPE": "Number" }`), a field may be an element or an
 * attribute (`<LEDGER NAME="...">` vs `<NAME>...</NAME>`), a name may be nested
 * in a language list, and rows may be nested at different depths. Everything
 * below is written to tolerate all of that rather than assume one layout.
 */

// ---------------------------------------------------------------------------
// Low-level value coercion
// ---------------------------------------------------------------------------

/** Unwrap a fast-xml-parser value to a scalar: handles {#text}, arrays, plain. */
function unwrap(raw: unknown): unknown {
  if (Array.isArray(raw)) return unwrap(raw[0]);
  if (raw != null && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    return "#text" in o ? o["#text"] : undefined;
  }
  return raw;
}

/** Coerce any Tally value to a number. Handles "1,234.50", " 212", "500 Cr". */
export function toNumber(raw: unknown): number {
  const v = unwrap(raw);
  if (typeof v === "number") return v;
  if (v == null) return 0;
  const s = String(v).trim();
  if (!s) return 0;
  const isCr = /\bcr\b/i.test(s);
  const cleaned = s.replace(/[^0-9.\-]/g, "");
  const n = Number(cleaned);
  if (Number.isNaN(n)) return 0;
  // Legacy fallback: if there's an explicit "Cr", return negative.
  return isCr && n > 0 ? -n : n;
}

/** 
 * Coerce a Tally balance to a number where Positive = Debit, Negative = Credit. 
 * Tally natively stores and exports balances such that Negative = Debit and Positive = Credit.
 */
export function toBalance(raw: unknown): number {
  const v = unwrap(raw);
  if (typeof v === "number") return -v;
  if (v == null) return 0;
  const s = String(v).trim();
  if (!s) return 0;
  
  const isCr = /\bcr\b/i.test(s);
  const isDr = /\bdr\b/i.test(s);
  const cleaned = s.replace(/[^0-9.\-]/g, "");
  const n = Number(cleaned);
  if (Number.isNaN(n)) return 0;
  
  if (isCr) return -Math.abs(n);
  if (isDr) return Math.abs(n);

  // Raw string number without suffix. Follow native convention: Negative = Dr.
  return -n;
}

/** Coerce any Tally value to trimmed text. */
export function toText(raw: unknown): string {
  const v = unwrap(raw);
  return v == null ? "" : String(v).trim();
}

export function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

// ---------------------------------------------------------------------------
// Flexible field + row access
// ---------------------------------------------------------------------------

/**
 * Find a field on a record by any candidate name, case-insensitively, matching
 * both element (`<GUID>`) and attribute (`@_NAME`) forms. Returns the first
 * non-empty value found.
 */
function field(record: unknown, candidates: string[]): unknown {
  if (!record || typeof record !== "object") return undefined;
  const obj = record as Record<string, unknown>;
  const wanted = candidates.map((c) => c.toLowerCase());
  for (const w of wanted) {
    for (const key of Object.keys(obj)) {
      const kl = key.toLowerCase();
      if (kl === w || kl === "@_" + w) {
        const v = unwrap(obj[key]);
        if (v !== undefined && v !== null && String(v).trim() !== "") return v;
      }
    }
  }
  return undefined;
}

const fieldNum = (record: unknown, ...c: string[]) => toNumber(field(record, c));
const fieldBalance = (record: unknown, ...c: string[]) => toBalance(field(record, c));
const fieldText = (record: unknown, ...c: string[]) => toText(field(record, c));
const fieldBool = (record: unknown, ...c: string[]) =>
  /^(yes|true|1)$/i.test(toText(field(record, c)));

/** Recursively collect every element with the given tag (case-insensitive). */
function findElements(node: unknown, tag: string): unknown[] {
  const out: unknown[] = [];
  const target = tag.toLowerCase();
  const walk = (n: unknown) => {
    if (n == null || typeof n !== "object") return;
    for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
      if (k.toLowerCase() === target) {
        for (const item of asArray(v)) out.push(item);
      } else {
        for (const item of asArray(v)) walk(item);
      }
    }
  };
  walk(node);
  return out;
}

/**
 * Pull the rows for a collection tag from a parsed Tally response, tolerant of
 * nesting depth. Searches BODY.DATA first (so the CMPINFO summary counts in
 * BODY.DESC — e.g. `<LEDGER>0</LEDGER>` — are ignored), then the whole tree.
 */
export function extractRows(parsed: unknown, tag: string): unknown[] {
  const p = parsed as
    | { ENVELOPE?: { BODY?: { DATA?: unknown } } }
    | undefined;
  const data = p?.ENVELOPE?.BODY?.DATA;
  let rows = data ? findElements(data, tag) : [];
  if (rows.length === 0) rows = findElements(parsed, tag);
  // Only keep object rows (a stray scalar like a CMPINFO count isn't a record).
  return rows.filter((r) => r != null && typeof r === "object");
}

/** A name may be an attribute, an element, or nested in a language list. */
function extractName(record: unknown): string {
  const direct = fieldText(record, "NAME");
  if (direct) return direct;
  if (record && typeof record === "object") {
    const obj = record as Record<string, unknown>;
    for (const ln of asArray(obj["LANGUAGENAME.LIST"])) {
      const lnObj = ln as Record<string, unknown>;
      for (const nl of asArray(lnObj?.["NAME.LIST"])) {
        const nm = fieldText(nl, "NAME") || toText(nl);
        if (nm) return nm;
      }
    }
  }
  return "";
}

// ---------------------------------------------------------------------------
// DTO transforms
// ---------------------------------------------------------------------------

export function transformCompanies(raw: unknown[]): CompanyDTO[] {
  return asArray(raw)
    .map((c) => ({
      guid: fieldText(c, "GUID"),
      name: extractName(c),
      startingFrom: fieldText(c, "STARTINGFROM", "STARTINGDATE") || undefined,
    }))
    .filter((c) => c.name);
}

export function transformLedgers(raw: unknown[]): LedgerDTO[] {
  return asArray(raw)
    .map((l) => {
      const name = extractName(l);
      return {
        // Fall back to the name as the key for versions that omit GUID.
        tallyGuid: fieldText(l, "GUID") || name,
        name,
        parent: fieldText(l, "PARENT"),
        closingBalance: fieldBalance(l, "CLOSINGBALANCE"),
        openingBalance: fieldBalance(l, "OPENINGBALANCE"),
        alterId: fieldNum(l, "ALTERID"),
        gstin: fieldText(l, "PARTYGSTIN") || undefined,
        state: fieldText(l, "LEDSTATENAME") || undefined,
        pan: fieldText(l, "INCOMETAXNUMBER") || undefined,
      };
    })
    .filter((l) => l.tallyGuid && l.name);
}

/** Tally dates arrive as YYYYMMDD (sometimes DD-MM-YYYY); normalize to ISO. */
export function tallyDateToISO(raw: unknown): string {
  const s = toText(raw);
  if (!s) return "";
  const ymd = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy)
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/** Voucher amount: a direct field, else the largest ledger-entry amount. */
function extractVoucherAmount(v: unknown): number {
  const direct = fieldNum(v, "AMOUNT");
  if (direct) return Math.abs(direct);
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    for (const key of ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"]) {
      let max = 0;
      for (const e of asArray(obj[key])) {
        const amt = Math.abs(fieldNum(e, "AMOUNT"));
        if (amt > max) max = amt;
      }
      if (max) return max;
    }
  }
  return 0;
}

/** The voucher's ledger lines, with amounts flipped to our Dr-positive convention. */
function extractVoucherEntries(v: unknown): VoucherEntry[] {
  const out: VoucherEntry[] = [];
  if (!v || typeof v !== "object") return out;
  const obj = v as Record<string, unknown>;

  const pushEntry = (e: unknown) => {
    const ledgerName = fieldText(e, "LEDGERNAME");
    if (!ledgerName) return;

    const bankAllocations: any[] = [];
    for (const ba of asArray((e as any)["BANKALLOCATIONS.LIST"])) {
      bankAllocations.push({
        date: fieldText(ba, "DATE"),
        instrumentDate: fieldText(ba, "INSTRUMENTDATE"),
        instrumentNumber: fieldText(ba, "INSTRUMENTNUMBER"),
        transactionType: fieldText(ba, "TRANSACTIONTYPE"),
        paymentFavouring: fieldText(ba, "PAYMENTFAVOURING"),
        amount: fieldNum(ba, "AMOUNT"),
        bankersDate: fieldText(ba, "BANKERSDATE"),
      });
    }

    // Tally native AMOUNT is Dr-negative; flip to our Dr-positive convention.
    out.push({
      ledgerName,
      amount: -fieldNum(e, "AMOUNT"),
      ...(bankAllocations.length > 0 ? { bankAllocations } : {}),
    });
  };

  // Tally emits the SAME ledger lines under multiple sibling tags (e.g. both
  // ALLLEDGERENTRIES.LIST and LEDGERENTRIES.LIST). Reading more than one double-counts
  // every line — which inflates the ledger balances it touches. So take the FIRST tag
  // that is present in each group, never several.
  const firstPresent = (o: Record<string, unknown>, keys: string[]): unknown[] => {
    for (const k of keys) if (o[k] != null) return asArray(o[k]);
    return [];
  };

  // The voucher's ledger postings. ALLLEDGERENTRIES.LIST is Tally's COMPLETE
  // accounting view — for an item invoice it already includes the sales/purchase
  // ledger derived from the stock lines. So we read exactly ONE ledger list here and
  // must NOT also add the inventory's ACCOUNTINGALLOCATIONS: those are the same sales
  // postings in a per-item form, and adding them double-posts the income/expense leg
  // (observed: GST item invoices came back with "Sale Gst" twice, unbalanced by the
  // taxable value). ALLLEDGERENTRIES is authoritative; take it if present, else the
  // plain LEDGERENTRIES.LIST.
  for (const e of firstPresent(obj, ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"])) {
    pushEntry(e);
  }

  return out;
}

function extractTaxBreakups(v: unknown): TaxBreakup[] {
  const breakups = new Map<number, TaxBreakup>();

  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    const keys = ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST", "ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST"];
    
    for (const key of keys) {
      for (const e of asArray(obj[key])) {
        // Find rate. Tally stores rate in GSTTAXRATE (or sometimes inside nested RATEDETAILS.LIST)
        let rate = fieldNum(e, "GSTTAXRATE");
        if (!rate && e && typeof e === "object") {
          // Look into RATEDETAILS.LIST if present
          const rdList = asArray((e as any)["RATEDETAILS.LIST"]);
          for (const rd of rdList) {
            if (fieldText(rd, "GSTRATEDUTYHEAD") === "Central Tax" || fieldText(rd, "GSTRATEDUTYHEAD") === "State Tax") {
              rate = fieldNum(rd, "GSTRATE") * 2; // CGST/SGST rate is half of IGST rate
              break;
            }
            if (fieldText(rd, "GSTRATEDUTYHEAD") === "Integrated Tax") {
              rate = fieldNum(rd, "GSTRATE");
              break;
            }
          }
        }

        const taxable = fieldNum(e, "GSTASSESSABLEVALUE") || fieldNum(e, "VATASSESSABLEVALUE") || 0;
        const igst = fieldNum(e, "IGSTLIABILITY");
        const cgst = fieldNum(e, "CGSTLIABILITY");
        const sgst = fieldNum(e, "SGSTLIABILITY");
        
        if (rate > 0 || taxable > 0 || igst > 0 || cgst > 0 || sgst > 0) {
          const b = breakups.get(rate) || {
            taxRate: rate,
            taxableValue: 0,
            igstAmount: 0,
            cgstAmount: 0,
            sgstAmount: 0,
          };
          b.taxableValue += taxable;
          b.igstAmount += igst;
          b.cgstAmount += cgst;
          b.sgstAmount += sgst;
          breakups.set(rate, b);
        }
      }
    }
  }
  return Array.from(breakups.values());
}

import type { TdsBreakup } from "@tally-sync/shared";

function extractTdsBreakups(v: unknown): TdsBreakup[] {
  const out: TdsBreakup[] = [];
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    for (const key of ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"]) {
      for (const e of asArray(obj[key])) {
        const ledgerName = fieldText(e, "LEDGERNAME");
        for (const tds of asArray((e as any)["TDSEXPENSEALLOCATIONS.LIST"])) {
          const sectionCode = fieldText(tds, "TDSNATUREOFPAYMENT");
          if (sectionCode) {
            out.push({
              ledgerName: ledgerName || "",
              sectionCode,
              taxableValue: fieldNum(tds, "TDSAPPLICABLEAMOUNT"),
              tdsAmount: fieldNum(tds, "TDSAMOUNT"),
              rate: 0, // Not explicitly stored in TDSEXPENSEALLOCATIONS.LIST usually
            });
          }
        }
      }
    }
  }
  return out;
}

/**
 * Order numbers this voucher was booked AGAINST — Tally's order tracking. When a
 * bill is made against a Sales/Purchase Order, each inventory line carries the
 * chosen order number in BATCHALLOCATIONS.LIST → ORDERNO. The voucher-level
 * Reference field is included too (accountants often type the order no. there when
 * they don't use formal tracking). Used to link bills back to their orders.
 */
function extractOrderRefs(v: unknown): string[] {
  // Tally renders an EMPTY reference as a control char + "Not Applicable"
  // (arrives as "&#4; Not Applicable") — that's "no reference", not a reference.
  const clean = (s: string) =>
    s.replace(/&#\d+;/g, " ").replace(/[\u0000-\u001f]/g, " ").trim();
  const isJunk = (s: string) => !s || /^not\s*applicable$/i.test(s);

  const refs = new Set<string>();
  const add = (raw: string) => {
    const r = clean(raw);
    if (!isJunk(r)) refs.add(r);
  };
  for (const ba of findElements(v, "BATCHALLOCATIONS.LIST")) {
    add(fieldText(ba, "ORDERNO"));
  }
  add(fieldText(v, "REFERENCE", "BASICORDERREF"));
  return [...refs];
}

export function transformVouchers(raw: unknown[]): VoucherDTO[] {
  return asArray(raw)
    .map((v) => {
      const date =
        tallyDateToISO(field(v, ["DATE", "VOUCHERDATE"])) ||
        new Date().toISOString().slice(0, 10);
      const voucherType = fieldText(v, "VOUCHERTYPENAME", "VCHTYPE", "VOUCHERTYPE");
      const voucherNumber = fieldText(v, "VOUCHERNUMBER", "VCHNO");
      return {
        // Fall back to a composite key for versions that omit the voucher GUID.
        tallyGuid:
          fieldText(v, "GUID") ||
          [voucherType, voucherNumber, date].filter(Boolean).join("|"),
        date,
        voucherType,
        voucherNumber,
        partyName: fieldText(v, "PARTYLEDGERNAME", "PARTYNAME", "LEDGERNAME"),
        amount: extractVoucherAmount(v),
        narration: fieldText(v, "NARRATION"),
        alterId: fieldNum(v, "ALTERID"),
        entries: extractVoucherEntries(v),
        taxBreakups: extractTaxBreakups(v),
        tdsBreakups: extractTdsBreakups(v),
        // Tally excludes Optional/cancelled vouchers from all balances; carry the
        // flags so the server can too. (Absent field → false, so old XML is safe.)
        isOptional: fieldBool(v, "ISOPTIONAL"),
        isCancelled: fieldBool(v, "ISCANCELLED"),
        orderRefs: extractOrderRefs(v),
      };
    })
    .filter((v) => v.tallyGuid);
}

export function transformGroups(raw: unknown[]): GroupDTO[] {
  return asArray(raw)
    .map((g) => {
      const name = extractName(g);
      return {
        tallyGuid: fieldText(g, "GUID") || name,
        name,
        parent: fieldText(g, "PARENT"),
        isRevenue: fieldBool(g, "ISREVENUE"),
        isDeemedPositive: fieldBool(g, "ISDEEMEDPOSITIVE"),
        alterId: fieldNum(g, "ALTERID"),
      };
    })
    .filter((g) => g.name);
}
