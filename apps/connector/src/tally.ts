import axios, { AxiosError } from "axios";
import { XMLParser } from "fast-xml-parser";
import type { CompanyDTO, LedgerDTO, VoucherDTO } from "@tally-sync/shared";
import {
  extractRows,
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
      ["Name", "Parent", "Guid", "AlterID", "ClosingBalance", "OpeningBalance"],
      companyName
    );
    const data = await this.post(xml);
    return transformLedgers(extractRows(data, "LEDGER"));
  }

  async listVouchers(
    companyName: string,
    fromDate: string,
    toDate: string
  ): Promise<VoucherDTO[]> {
    const xml = voucherCollectionRequest(companyName, fromDate, toDate);
    const data = await this.post(xml);
    return transformVouchers(extractRows(data, "VOUCHER"));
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

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
