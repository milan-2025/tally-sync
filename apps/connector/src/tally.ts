import axios, { AxiosError } from "axios";
import { XMLParser } from "fast-xml-parser";
import type {
  CompanyDTO,
  GroupDTO,
  LedgerDTO,
  VoucherDTO,
  VoucherItemInput,
  WriteLedgerPayload,
  WriteVoucherPayload,
} from "@tally-sync/shared";
import {
  extractRows,
  transformCompanies,
  transformGroups,
  transformLedgers,
  transformVouchers,
  toNumber,
  toText,
} from "./transform.js";
import { logger } from "./logger.js";

/** Outcome of importing one voucher/master into Tally. */
export interface ImportResult {
  ok: boolean;
  created: number;
  altered: number;
  lastVchId?: string;
  error?: string;
}

/**
 * Talks to TallyPrime over its local XML/HTTP interface (localhost:9000).
 * ODBC is deprecated in TallyPrime 4.0+, so we use XML/HTTP exclusively, and
 * the connector only ever makes *outbound* calls — port 9000 is never exposed.
 */

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
});

export class TallyUnreachableError extends Error {}

/**
 * Read timeout for Tally exports. Must be generous: the Voucher collection IGNORES
 * SVFROMDATE/SVTODATE and returns the ENTIRE book on every call, so a large company
 * (thousands of vouchers, each with ledger lines) can take minutes to serialise. The
 * old 30s limit made big-book backfills time out with zero vouchers fetched.
 */
const READ_TIMEOUT_MS = Number(process.env.TALLY_READ_TIMEOUT_MS || 600_000);

/**
 * Cap on a single Tally response. `Infinity` risks an OOM crash of the connector when
 * a request returns a pathologically large body (e.g. a big company's whole book with
 * every ledger entry). A finite cap makes axios reject it with a catchable error
 * instead — the process survives and logs it, rather than dying silently.
 */
const MAX_RESPONSE_BYTES = Number(
  process.env.TALLY_MAX_RESPONSE_BYTES || 400 * 1024 * 1024
);

export class TallyClient {
  constructor(private baseUrl: string) {}

  private async post(xml: string): Promise<any> {
    try {
      const res = await axios.post(this.baseUrl, xml, {
        headers: { "Content-Type": "text/xml;charset=utf-8" },
        timeout: READ_TIMEOUT_MS,
        responseType: "text",
        maxContentLength: MAX_RESPONSE_BYTES,
        maxBodyLength: MAX_RESPONSE_BYTES,
      });
      return parser.parse(res.data);
    } catch (err) {
      const e = err as AxiosError;
      if (e.code === "ECONNREFUSED" || e.code === "ECONNABORTED") {
        throw new TallyUnreachableError(
          `Cannot reach TallyPrime at ${this.baseUrl}. In Tally: F1 (Help) → ` +
            `Settings → Advanced Configuration → enable the HTTP server (port ` +
            `9000), and make sure a company is loaded.`
        );
      }
      throw err;
    }
  }

  /** Verify Tally is reachable before starting the sync loop. */
  async ping(): Promise<boolean> {
    try {
      await this.listCompanies();
      return true;
    } catch (err) {
      if (err instanceof TallyUnreachableError) return false;
      throw err;
    }
  }

  async listCompanies(): Promise<CompanyDTO[]> {
    const xml = collectionRequest("TallySyncCompanies", "Company", [
      "Name",
      "Guid",
      "StartingFrom",
    ]);
    const data = await this.post(xml);
    return transformCompanies(extractRows(data, "COMPANY"));
  }

  async listLedgers(companyName: string): Promise<LedgerDTO[]> {
    const xml = collectionRequest(
      "TallySyncLedgers",
      "Ledger",
      ["Name", "Parent", "Guid", "AlterID", "ClosingBalance", "OpeningBalance", "PartyGSTIN", "LedStateName", "IncomeTaxNumber"],
      companyName
    );
    const data = await this.post(xml);
    return transformLedgers(extractRows(data, "LEDGER"));
  }

  async listGroups(companyName: string): Promise<GroupDTO[]> {
    const xml = collectionRequest(
      "TallySyncGroups",
      "Group",
      ["Name", "Parent", "Guid", "IsRevenue", "IsDeemedPositive", "AlterID"],
      companyName
    );
    const data = await this.post(xml);
    return transformGroups(extractRows(data, "GROUP"));
  }

  async listVouchers(
    companyName: string,
    fromDate: string,
    toDate: string,
    alterId: number
  ): Promise<VoucherDTO[]> {
    const raw = await this.rawVouchers(companyName, fromDate, toDate, alterId);
    const data = parser.parse(raw);
    return transformVouchers(extractRows(data, "VOUCHER"));
  }

  /**
   * Every voucher's GUID + AlterID + date (no ledger entries) — a small response used
   * to plan the chunked backfill AND to prune vouchers deleted in Tally.
   *
   * CRITICAL: this returns only the vouchers in Tally's CURRENTLY LOADED PERIOD, not
   * the whole book (Tally ignores the SVFROMDATE/SVTODATE we ask for and answers for
   * the loaded period). The dates come back so callers can tell which window this
   * result actually covers — pruning outside it would delete real history.
   */
  async listVoucherIndex(
    companyName: string
  ): Promise<{ guid: string; alterId: number; date: string }[]> {
    const raw = await this.rawPost(voucherAlterIdRequest(companyName));
    const data = parser.parse(raw);
    return transformVouchers(extractRows(data, "VOUCHER"))
      .map((v) => ({ guid: v.tallyGuid, alterId: v.alterId || 0, date: v.date }))
      .sort((a, b) => a.alterId - b.alterId);
  }

  /** Vouchers with AlterID in (loAlterId, hiAlterId], WITH ledger entries. */
  async listVouchersByAlterIdRange(
    companyName: string,
    loAlterId: number,
    hiAlterId: number
  ): Promise<VoucherDTO[]> {
    const raw = await this.rawPost(
      voucherRangeRequest(companyName, loAlterId, hiAlterId)
    );
    const data = parser.parse(raw);
    return transformVouchers(extractRows(data, "VOUCHER"));
  }

  /**
   * Vouchers for a date window via the **Day Book report** export.
   *
   * Why not the Voucher collection (`listVouchers`)? Because a Collection's
   * `FETCH AllLedgerEntries` only resolves for vouchers inside the company's
   * currently-loaded period. Ask it for a PREVIOUS financial year and Tally returns
   * each voucher's header (date/number/amount) with an EMPTY ledger-entry list — so
   * the history looks synced but every voucher is hollow, and derived balances are
   * silently wrong. (Observed: a book with 4,720 vouchers had lines for the 933 in the
   * current FY and none for the 3,782 before it — a clean split at 1-Apr.)
   *
   * The Day Book report is the same thing the manual `Display → Day Book → Export XML`
   * path produces — the format our file importer already consumes — and it returns
   * complete vouchers for whatever SVFROMDATE/SVTODATE window is asked for. Use this
   * for the history backfill; the collection + AlterID filter remains for deltas,
   * where the changed vouchers are in-period anyway.
   */
  async listVouchersByDate(
    companyName: string,
    fromDate: string,
    toDate: string
  ): Promise<VoucherDTO[]> {
    const raw = await this.rawPost(dayBookRequest(companyName, fromDate, toDate));
    const data = parser.parse(raw);
    return transformVouchers(extractRows(data, "VOUCHER"));
  }

  /**
   * POST an Import Data request and parse Tally's result. A Tally-side rejection
   * (unbalanced, missing ledger, bad field, …) comes back as `ok: false` with
   * `error`; an unreachable Tally throws so the caller can retry, not fail.
   */
  private async runImport(xml: string): Promise<ImportResult> {
    logger.debug({ xml }, "Import XML request");
    let rawResponse: string;
    try {
      const res = await axios.post(this.baseUrl, xml, {
        headers: { "Content-Type": "text/xml;charset=utf-8" },
        timeout: 30_000,
        responseType: "text",
      });
      rawResponse = typeof res.data === "string" ? res.data : String(res.data);
    } catch (err) {
      const e = err as AxiosError;
      if (e.code === "ECONNREFUSED" || e.code === "ECONNABORTED") {
        throw new TallyUnreachableError(
          `Cannot reach TallyPrime at ${this.baseUrl}.`
        );
      }
      throw err;
    }
    logger.debug({ rawResponse }, "Tally import raw response");

    const data = parser.parse(rawResponse);
    const created = toNumber(findFirst(data, "CREATED"));
    const altered = toNumber(findFirst(data, "ALTERED"));
    const errors = toNumber(findFirst(data, "ERRORS"));
    const exceptions = toNumber(findFirst(data, "EXCEPTIONS"));
    const lineError = toText(findFirst(data, "LINEERROR"));
    const lastVchId = toText(findFirst(data, "LASTVCHID")) || undefined;
    const ok = errors === 0 && exceptions === 0 && created + altered >= 1;
    logger.info({ created, altered, errors, exceptions, lineError, ok }, "Import result");
    return {
      ok,
      created,
      altered,
      lastVchId,
      error: ok
        ? undefined
        : lineError ||
          `Tally rejected the import (errors=${errors}, exceptions=${exceptions})`,
    };
  }

  /** Create a voucher. Tally assigns the voucher number and GUID. */
  async importVoucher(
    companyName: string,
    payload: WriteVoucherPayload,
    action: "Create" | "Alter" = "Create"
  ): Promise<ImportResult> {
    const result = await this.runImport(voucherImportRequest(companyName, payload, action));
    // Item invoices need a licensed Tally with Item-Invoice mode enabled; when
    // they're rejected with no useful message (Educational mode / feature off),
    // surface a clear explanation instead of the generic "exceptions" text.
    if (!result.ok && payload.items && payload.items.length > 0) {
      const informative = /does not exist|invalid|mismatch|balance/i.test(
        result.error ?? ""
      );
      if (!informative) {
        result.error =
          "Tally rejected this item invoice. This usually means Tally is in " +
          "Educational mode, or Item-Invoice / inventory features aren't enabled " +
          "for this voucher type. It works on a licensed TallyPrime with Item " +
          "Invoice enabled (F11).";
      }
    }
    return result;
  }

  /** Create a master (a ledger under a group: customer/supplier/bank/…). */
  importLedger(companyName: string, payload: WriteLedgerPayload): Promise<ImportResult> {
    return this.runImport(ledgerImportRequest(companyName, payload));
  }

  // --- Raw responses (for --diagnose): return Tally's XML verbatim so we can
  //     inspect the actual structure when parsing yields nothing. ---
  private async rawPost(xml: string): Promise<string> {
    const started = Date.now();
    const res = await axios.post(this.baseUrl, xml, {
      headers: { "Content-Type": "text/xml;charset=utf-8" },
      timeout: READ_TIMEOUT_MS,
      responseType: "text",
      maxContentLength: MAX_RESPONSE_BYTES,
      maxBodyLength: MAX_RESPONSE_BYTES,
    });
    const body = typeof res.data === "string" ? res.data : String(res.data);
    // Size/duration visibility: big-book voucher pulls are where the connector
    // struggles, so log how large and how slow each response was.
    logger.info(
      { bytes: body.length, ms: Date.now() - started },
      "Tally response received"
    );
    return body;
  }

  rawCompanies(): Promise<string> {
    return this.rawPost(
      collectionRequest("TallySyncCompanies", "Company", [
        "Name",
        "Guid",
        "StartingFrom",
      ])
    );
  }

  rawLedgers(companyName: string): Promise<string> {
    return this.rawPost(
      collectionRequest(
        "TallySyncLedgers",
        "Ledger",
        ["Name", "Parent", "Guid", "AlterID", "ClosingBalance", "OpeningBalance", "PARTYGSTIN", "LEDSTATENAME"],
        companyName
      )
    );
  }

  rawVouchers(companyName: string, fromDate: string, toDate: string, alterId: number): Promise<string> {
    return this.rawPost(voucherCollectionRequest(companyName, fromDate, toDate, alterId));
  }

  /** Raw Day Book export — for --diagnose, to compare against the collection. */
  rawDayBook(companyName: string, fromDate: string, toDate: string): Promise<string> {
    return this.rawPost(dayBookRequest(companyName, fromDate, toDate));
  }
}

// ---------------------------------------------------------------------------
// XML request builders
// ---------------------------------------------------------------------------

/**
 * Build a Tally "Export Collection" request with an explicit FETCH list.
 *
 * IMPORTANT: `id` (the collection NAME/ID) must NOT match a Tally built-in
 * collection name like "List of Ledgers" or "List of Companies". When it does,
 * Tally intermittently serves its own built-in collection — which returns names
 * only and IGNORES our FETCH — so GUID/AlterID/balances come back empty and sync
 * silently breaks. Always use a unique, app-prefixed name (e.g. TallySyncLedgers).
 */
function collectionRequest(
  id: string,
  type: string,
  fetchFields: string[],
  companyName?: string
): string {
  const companyVar = companyName
    ? `<SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>`
    : "";
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>${escapeXml(id)}</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVTODATE>20991231</SVTODATE>
        ${companyVar}
      </STATICVARIABLES>
      <TDL><TDLMESSAGE>
        <COLLECTION NAME="${escapeXml(id)}" ISMODIFY="No">
          <TYPE>${escapeXml(type)}</TYPE>
          <FETCH>${fetchFields.join(", ")}</FETCH>
        </COLLECTION>
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

/**
 * Day Book REPORT export for a date window — returns COMPLETE vouchers (including
 * ledger entries) for any period, unlike a Voucher collection whose
 * `FETCH AllLedgerEntries` only populates inside the currently-loaded period.
 * This is the request the manual `Display → Day Book → Export XML` flow makes.
 */
function dayBookRequest(
  companyName: string,
  fromDate: string,
  toDate: string
): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Data</TYPE>
    <ID>Day Book</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVFROMDATE>${fromDate}</SVFROMDATE>
        <SVTODATE>${toDate}</SVTODATE>
        <EXPLODEFLAG>Yes</EXPLODEFLAG>
      </STATICVARIABLES>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

function voucherCollectionRequest(
  companyName: string,
  fromDate: string,
  toDate: string,
  alterId: number
): string {
  const dates = alterId === 0
    ? `<SVFROMDATE>${fromDate}</SVFROMDATE>\n        <SVTODATE>${toDate}</SVTODATE>`
    : "";
  
  const filtersTag = alterId > 0 ? `<FILTERS>DeltaFilter</FILTERS>` : "";
  const filterFormula = alterId > 0 ? `\n        <SYSTEM TYPE="Formulae" NAME="DeltaFilter">$AlterId &gt; ${alterId}</SYSTEM>` : "";

  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>TallySyncVouchers</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        ${dates}
      </STATICVARIABLES>
      <TDL><TDLMESSAGE>
        <COLLECTION NAME="TallySyncVouchers" ISMODIFY="No">
          <TYPE>Voucher</TYPE>
          <FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName, Amount, Guid, AlterID, Narration, Reference, IsOptional, IsCancelled, AllLedgerEntries, AllInventoryEntries</FETCH>
          ${filtersTag}
        </COLLECTION>${filterFormula}
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

/**
 * Lightweight voucher fetch — headers + AlterID only, NO ledger entries. Even for a
 * whole book this is small (a few KB per hundred vouchers), so it's a safe way to
 * learn the AlterID distribution before pulling the heavy, entry-laden data in chunks.
 */
function voucherAlterIdRequest(companyName: string): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>TallySyncVchIds</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVFROMDATE>19800401</SVFROMDATE>
        <SVTODATE>20991231</SVTODATE>
      </STATICVARIABLES>
      <TDL><TDLMESSAGE>
        <COLLECTION NAME="TallySyncVchIds" ISMODIFY="No">
          <TYPE>Voucher</TYPE>
          <FETCH>Guid, AlterID, Date</FETCH>
        </COLLECTION>
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

/**
 * Voucher fetch bounded to an AlterID range, WITH ledger entries. This is how the
 * backfill chunks a large book: the collection ignores SVFROMDATE/SVTODATE and would
 * otherwise return the entire book (100s of MB) in one response — but it DOES honor a
 * FILTER formula (the delta sync relies on exactly this), so `$AlterId > lo AND
 * $AlterId <= hi` returns just that slice, keeping each response small.
 */
function voucherRangeRequest(
  companyName: string,
  loAlterId: number,
  hiAlterId: number
): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>TallySyncVchRange</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVFROMDATE>19800401</SVFROMDATE>
        <SVTODATE>20991231</SVTODATE>
      </STATICVARIABLES>
      <TDL><TDLMESSAGE>
        <COLLECTION NAME="TallySyncVchRange" ISMODIFY="No">
          <TYPE>Voucher</TYPE>
          <FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName, Amount, Guid, AlterID, Narration, Reference, IsOptional, IsCancelled, AllLedgerEntries, AllInventoryEntries</FETCH>
          <FILTERS>RangeFilter</FILTERS>
        </COLLECTION>
        <SYSTEM TYPE="Formulae" NAME="RangeFilter">$AlterId &gt; ${loAlterId} AND $AlterId &lt;= ${hiAlterId}</SYSTEM>
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

/**
 * Build an Import Data request for one accounting voucher (Payment / Receipt /
 * Contra / Journal). Neutral lines are mapped to Tally's convention: a debit is
 * ISDEEMEDPOSITIVE=Yes with a negative AMOUNT, a credit is No with positive.
 */

/**
 * Tally's voucher import `<DATE>` element requires `YYYYMMDD` format (e.g.
 * `20260707`). The `D-MMM-YYYY` form works in some report contexts but is
 * rejected by many TallyPrime versions for voucher import with the error
 * "Voucher date is missing". `YYYYMMDD` is the canonical Tally date format
 * accepted across all versions and is immune to the company's date-format
 * setting.
 */
function tallyImportDate(iso: string): string {
  // iso is "YYYY-MM-DD" → strip hyphens → "YYYYMMDD"
  return iso.replace(/-/g, "");
}

function ledgerEntryXml(
  ledgerName: string, 
  drCr: "dr" | "cr", 
  amount: number, 
  tds?: import("@tally-sync/shared").TdsBreakup,
  bankAllocations?: import("@tally-sync/shared").BankAllocation[]
): string {
  const isDr = drCr === "dr";
  const amt = Math.abs(amount);
  const tdsXml = tds 
    ? `<TDSEXPENSEALLOCATIONS.LIST>
        <TDSNATUREOFPAYMENT>${escapeXml(tds.sectionCode)}</TDSNATUREOFPAYMENT>
        <TDSAPPLICABLEAMOUNT>${tds.taxableValue}</TDSAPPLICABLEAMOUNT>
        <TDSAMOUNT>${tds.tdsAmount}</TDSAMOUNT>
      </TDSEXPENSEALLOCATIONS.LIST>`
    : "";

  let bankXml = "";
  if (bankAllocations && bankAllocations.length > 0) {
    bankXml = bankAllocations.map(ba => {
      return `<BANKALLOCATIONS.LIST>
        <DATE>${ba.date}</DATE>
        <INSTRUMENTDATE>${ba.instrumentDate}</INSTRUMENTDATE>
        <INSTRUMENTNUMBER>${escapeXml(ba.instrumentNumber)}</INSTRUMENTNUMBER>
        <TRANSACTIONTYPE>${escapeXml(ba.transactionType)}</TRANSACTIONTYPE>
        ${ba.paymentFavouring ? `<PAYMENTFAVOURING>${escapeXml(ba.paymentFavouring)}</PAYMENTFAVOURING>` : ""}
        <AMOUNT>${drCr === "cr" ? Math.abs(ba.amount) : -Math.abs(ba.amount)}</AMOUNT>
        ${ba.bankersDate ? `<BANKERSDATE>${ba.bankersDate}</BANKERSDATE>` : ""}
      </BANKALLOCATIONS.LIST>`;
    }).join("\n        ");
  }

  return `<ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(ledgerName)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${isDr ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${isDr ? -amt : amt}</AMOUNT>
          ${tdsXml}
          ${bankXml}
        </ALLLEDGERENTRIES.LIST>`;
}

/** An inventory line + its accounting allocation for an item invoice. */
function inventoryEntryXml(
  item: VoucherItemInput,
  itemLedger: string,
  unit: string,
  isDebit: boolean
): string {
  const amt = Math.abs(item.amount);
  const tallyAmt = isDebit ? -amt : amt; // Tally: debit negative
  const dp = isDebit ? "Yes" : "No";
  const u = escapeXml(unit);
  return `<ALLINVENTORYENTRIES.LIST>
          <STOCKITEMNAME>${escapeXml(item.stockItem)}</STOCKITEMNAME>
          <ISDEEMEDPOSITIVE>${dp}</ISDEEMEDPOSITIVE>
          <RATE>${item.rate}/${u}</RATE>
          <AMOUNT>${tallyAmt}</AMOUNT>
          <ACTUALQTY>${item.quantity} ${u}</ACTUALQTY>
          <BILLEDQTY>${item.quantity} ${u}</BILLEDQTY>
          <ACCOUNTINGALLOCATIONS.LIST>
            <LEDGERNAME>${escapeXml(itemLedger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${dp}</ISDEEMEDPOSITIVE>
            <AMOUNT>${tallyAmt}</AMOUNT>
          </ACCOUNTINGALLOCATIONS.LIST>
        </ALLINVENTORYENTRIES.LIST>`;
}

function voucherImportRequest(
  companyName: string,
  payload: WriteVoucherPayload,
  action: "Create" | "Alter" = "Create"
): string {
  const date = tallyImportDate(payload.date); // yyyy-mm-dd → YYYYMMDD
  const itemInvoice = !!(payload.items?.length && payload.itemLedger);
  // Item invoices need Invoice mode; plain accounting vouchers use voucher mode.
  const objView = itemInvoice ? "Invoice Voucher View" : "Accounting Voucher View";

  const ledgerLines = payload.lines
    .map((l) => {
      const tds = payload.tdsBreakups?.find(t => t.ledgerName === l.ledgerName);
      return ledgerEntryXml(l.ledgerName, l.drCr, l.amount, tds, l.bankAllocations);
    })
    .join("\n        ");

  let inventoryLines = "";
  if (itemInvoice) {
    const isDebit = payload.voucherKind === "Purchase"; // Sales credits stock
    const unit = payload.unit || "Pcs";
    inventoryLines = payload
      .items!.map((i) => inventoryEntryXml(i, payload.itemLedger!, unit, isDebit))
      .join("\n        ");
  }

  const vchKeyAttr = action === "Alter" && payload.tallyGuid ? ` VCHKEY="${escapeXml(payload.tallyGuid)}"` : "";
  const vchNoAttr = action === "Alter" && payload.voucherNumber ? ` VCHNO="${escapeXml(payload.voucherNumber)}"` : "";

  return `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY><IMPORTDATA>
    <REQUESTDESC>
      <REPORTNAME>Vouchers</REPORTNAME>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVFROMDATE>${date}</SVFROMDATE>
        <SVTODATE>${date}</SVTODATE>
      </STATICVARIABLES>
    </REQUESTDESC>
    <REQUESTDATA>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${escapeXml(payload.voucherKind)}" ACTION="${action}" OBJVIEW="${objView}"${vchKeyAttr}${vchNoAttr}>
          <DATE>${date}</DATE>
          <EFFECTIVEDATE>${date}</EFFECTIVEDATE>
          <VOUCHERTYPENAME>${escapeXml(payload.voucherKind)}</VOUCHERTYPENAME>
          <NARRATION>${escapeXml(payload.narration ?? "")}</NARRATION>
          ${ledgerLines}
          ${inventoryLines}
        </VOUCHER>
      </TALLYMESSAGE>
    </REQUESTDATA>
  </IMPORTDATA></BODY>
</ENVELOPE>`;
}

/**
 * Build an Import Data request for a master (a ledger under a group). Verified
 * against a live TallyPrime: NAME.LIST is required.
 * OPENINGBALANCE sign: Tally native format is Negative = Debit, Positive = Credit.
 * The payload.openingBalance convention is Positive = Debit, Negative = Credit, 
 * so we invert it before writing to XML.
 * Re-creating an existing name ALTERs it (no duplicate).
 */
function ledgerImportRequest(
  companyName: string,
  payload: WriteLedgerPayload
): string {
  const name = escapeXml(payload.name);
  // Invert sign: payload is Positive=Dr, Tally expects Negative=Dr
  const tallyOb = payload.openingBalance != null ? -payload.openingBalance : undefined;
  const obLine =
    tallyOb != null && tallyOb !== 0 ? `<OPENINGBALANCE>${tallyOb}</OPENINGBALANCE>` : "";
  return `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY><IMPORTDATA>
    <REQUESTDESC>
      <REPORTNAME>All Masters</REPORTNAME>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
      </STATICVARIABLES>
    </REQUESTDESC>
    <REQUESTDATA>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="${name}" ACTION="Create">
          <NAME.LIST><NAME>${name}</NAME></NAME.LIST>
          <PARENT>${escapeXml(payload.parent)}</PARENT>
          <ISBILLWISEON>${payload.billwise ? "Yes" : "No"}</ISBILLWISEON>
          ${payload.pan ? `<INCOMETAXNUMBER>${escapeXml(payload.pan)}</INCOMETAXNUMBER>` : ""}
          ${obLine}
        </LEDGER>
      </TALLYMESSAGE>
    </REQUESTDATA>
  </IMPORTDATA></BODY>
</ENVELOPE>`;
}

/** First value of a tag anywhere in a parsed Tally response (case-insensitive). */
function findFirst(node: unknown, tag: string): unknown {
  const target = tag.toLowerCase();
  let found: unknown;
  const walk = (n: unknown) => {
    if (found !== undefined || n == null || typeof n !== "object") return;
    for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
      if (found !== undefined) return;
      if (k.toLowerCase() === target) {
        found = Array.isArray(v) ? v[0] : v;
        return;
      }
      if (Array.isArray(v)) v.forEach(walk);
      else walk(v);
    }
  };
  walk(node);
  return found;
}

// ---------------------------------------------------------------------------

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
