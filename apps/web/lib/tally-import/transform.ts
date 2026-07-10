import type {
  CompanyDTO,
  GroupDTO,
  LedgerDTO,
  VoucherDTO,
  VoucherEntry,
  TaxBreakup,
  TdsBreakup,
} from "@tally-sync/shared";

/**
 * Version-agnostic parsing of TallyPrime XML — copied from the connector's
 * transform.ts so the web-app file importer reuses the exact same, battle-tested
 * parsing (element vs attribute, {#text} wrappers, nested rows, Dr/Cr signs).
 */

// ---------------------------------------------------------------------------
// Low-level value coercion
// ---------------------------------------------------------------------------

function unwrap(raw: unknown): unknown {
  if (Array.isArray(raw)) return unwrap(raw[0]);
  if (raw != null && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    return "#text" in o ? o["#text"] : undefined;
  }
  return raw;
}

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
  return isCr && n > 0 ? -n : n;
}

/**
 * Coerce a Tally balance to a number where Positive = Debit, Negative = Credit.
 * Tally natively exports balances as Negative = Debit, Positive = Credit.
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
  return -n;
}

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

export function extractRows(parsed: unknown, tag: string): unknown[] {
  const p = parsed as { ENVELOPE?: { BODY?: { DATA?: unknown } } } | undefined;
  const data = p?.ENVELOPE?.BODY?.DATA;
  let rows = data ? findElements(data, tag) : [];
  if (rows.length === 0) rows = findElements(parsed, tag);
  return rows.filter((r) => r != null && typeof r === "object");
}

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

function extractVoucherEntries(v: unknown): VoucherEntry[] {
  const out: VoucherEntry[] = [];
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    for (const key of ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"]) {
      for (const e of asArray(obj[key])) {
        const ledgerName = fieldText(e, "LEDGERNAME");
        if (!ledgerName) continue;
        // Tally native AMOUNT is Dr-negative; flip to our Dr-positive convention.
        out.push({ ledgerName, amount: -fieldNum(e, "AMOUNT") });
      }
    }
  }
  return out;
}

function extractTaxBreakups(v: unknown): TaxBreakup[] {
  const breakups = new Map<number, TaxBreakup>();
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    const keys = [
      "ALLLEDGERENTRIES.LIST",
      "LEDGERENTRIES.LIST",
      "ALLINVENTORYENTRIES.LIST",
      "INVENTORYENTRIES.LIST",
    ];
    for (const key of keys) {
      for (const e of asArray(obj[key])) {
        let rate = fieldNum(e, "GSTTAXRATE");
        if (!rate && e && typeof e === "object") {
          const rdList = asArray((e as Record<string, unknown>)["RATEDETAILS.LIST"]);
          for (const rd of rdList) {
            const head = fieldText(rd, "GSTRATEDUTYHEAD");
            if (head === "Central Tax" || head === "State Tax") {
              rate = fieldNum(rd, "GSTRATE") * 2;
              break;
            }
            if (head === "Integrated Tax") {
              rate = fieldNum(rd, "GSTRATE");
              break;
            }
          }
        }
        const taxable =
          fieldNum(e, "GSTASSESSABLEVALUE") || fieldNum(e, "VATASSESSABLEVALUE") || 0;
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

function extractTdsBreakups(v: unknown): TdsBreakup[] {
  const out: TdsBreakup[] = [];
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    for (const key of ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"]) {
      for (const e of asArray(obj[key])) {
        const ledgerName = fieldText(e, "LEDGERNAME");
        for (const tds of asArray((e as Record<string, unknown>)["TDSEXPENSEALLOCATIONS.LIST"])) {
          const sectionCode = fieldText(tds, "TDSNATUREOFPAYMENT");
          if (sectionCode) {
            out.push({
              ledgerName: ledgerName || "",
              sectionCode,
              taxableValue: fieldNum(tds, "TDSAPPLICABLEAMOUNT"),
              tdsAmount: fieldNum(tds, "TDSAMOUNT"),
              rate: 0,
            });
          }
        }
      }
    }
  }
  return out;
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
