import axios, { AxiosError } from "axios";
import { XMLParser } from "fast-xml-parser";
import type { CompanyDTO, LedgerDTO, VoucherDTO } from "@tally-sync/shared";
import { logger } from "./logger.js";
import {
  asArray,
  transformCompanies,
  transformLedgers,
  transformVouchers,
} from "./transform.js";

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

export class TallyClient {
  constructor(private baseUrl: string) {}

  private async post(xml: string): Promise<any> {
    try {
      const res = await axios.post(this.baseUrl, xml, {
        headers: { "Content-Type": "text/xml;charset=utf-8" },
        timeout: 30_000,
        responseType: "text",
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
    const xml = collectionRequest("List of Companies", "Company", [
      "Name",
      "Guid",
      "StartingFrom",
    ]);
    const data = await this.post(xml);
    const rows = extractCollection(data, "COMPANY");
    return transformCompanies(rows);
  }

  async listLedgers(companyName: string): Promise<LedgerDTO[]> {
    const xml = collectionRequest(
      "List of Ledgers",
      "Ledger",
      ["Name", "Parent", "Guid", "AlterID", "ClosingBalance", "OpeningBalance"],
      companyName
    );
    const data = await this.post(xml);
    const rows = extractCollection(data, "LEDGER");
    return transformLedgers(rows);
  }

  async listVouchers(
    companyName: string,
    fromDate: string,
    toDate: string
  ): Promise<VoucherDTO[]> {
    const xml = voucherCollectionRequest(companyName, fromDate, toDate);
    const data = await this.post(xml);
    const rows = extractCollection(data, "VOUCHER");
    return transformVouchers(rows);
  }

  // --- Raw responses (for --diagnose): return Tally's XML verbatim so we can
  //     inspect the actual structure when parsing yields nothing. ---
  private async rawPost(xml: string): Promise<string> {
    const res = await axios.post(this.baseUrl, xml, {
      headers: { "Content-Type": "text/xml;charset=utf-8" },
      timeout: 30_000,
      responseType: "text",
    });
    return typeof res.data === "string" ? res.data : String(res.data);
  }

  rawCompanies(): Promise<string> {
    return this.rawPost(
      collectionRequest("List of Companies", "Company", [
        "Name",
        "Guid",
        "StartingFrom",
      ])
    );
  }

  rawLedgers(companyName: string): Promise<string> {
    return this.rawPost(
      collectionRequest(
        "List of Ledgers",
        "Ledger",
        ["Name", "Parent", "Guid", "AlterID", "ClosingBalance", "OpeningBalance"],
        companyName
      )
    );
  }

  rawVouchers(companyName: string, fromDate: string, toDate: string): Promise<string> {
    return this.rawPost(voucherCollectionRequest(companyName, fromDate, toDate));
  }
}

// ---------------------------------------------------------------------------
// XML request builders
// ---------------------------------------------------------------------------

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

function voucherCollectionRequest(
  companyName: string,
  fromDate: string,
  toDate: string
): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>Day Book</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVFROMDATE>${fromDate}</SVFROMDATE>
        <SVTODATE>${toDate}</SVTODATE>
      </STATICVARIABLES>
      <TDL><TDLMESSAGE>
        <COLLECTION NAME="Day Book" ISMODIFY="No">
          <TYPE>Voucher</TYPE>
          <FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName, Amount, Guid, AlterID, Narration</FETCH>
        </COLLECTION>
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

// ---------------------------------------------------------------------------
// Response extraction — Tally nests the rows a few different ways.
// ---------------------------------------------------------------------------

function extractCollection(data: any, tag: string): any[] {
  const collection =
    data?.ENVELOPE?.BODY?.DATA?.COLLECTION ??
    data?.ENVELOPE?.BODY?.DATA ??
    {};
  const rows = asArray(collection?.[tag]);
  if (rows.length === 0) {
    const line = data?.ENVELOPE?.BODY?.DATA?.LINEERROR;
    if (line) logger.warn({ tallyError: line }, "Tally returned a line error");
  }
  return rows;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
