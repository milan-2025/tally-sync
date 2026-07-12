/**
 * Talks to TallyPrime over its local XML/HTTP interface (default localhost:9000).
 *
 * This is the READ side only — the one-shot import helper never writes back into
 * Tally. It detects the currently-open company and exports its masters (groups,
 * ledgers) and day book (vouchers) as raw XML, which the web app then parses with
 * its existing `parseTallyExport`. So we return Tally's XML verbatim: no parsing
 * here beyond detecting the active company name.
 *
 * The XML request builders are lifted from the retired connector's `tally.ts`
 * (proven against live TallyPrime), minus all write-back / delta-sync machinery.
 */

const TALLY_URL = (process.env.TALLY_URL || "http://localhost:9000").replace(
  /\/+$/,
  ""
);

/** Tally is not reachable / no HTTP server / no company loaded. */
export class TallyUnreachableError extends Error {}

export interface PullResult {
  /** The company the data was pulled from (the one open in Tally). */
  tallyCompany: string;
  /** Raw Tally XML exports: [groups, ledgers, vouchers]. */
  xmls: string[];
  /**
   * True when the company is accessed over Tally.NET remote access. Over a
   * remote connection Tally serves masters (groups/ledgers) but NOT the day
   * book, so transaction history can't be pulled — the app should fall back to
   * a masters + opening-balances "cutover snapshot" and tell the user to run
   * the helper on the machine that physically holds the data for full history.
   */
  remote: boolean;
}

/** POST an XML request to Tally and return the raw response text. */
async function post(xml: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(TALLY_URL, {
      method: "POST",
      headers: { "Content-Type": "text/xml;charset=utf-8" },
      body: xml,
    });
  } catch (err) {
    // fetch throws on a refused/aborted connection — Tally isn't listening.
    throw new TallyUnreachableError(
      `Cannot reach TallyPrime at ${TALLY_URL}. In Tally: press F1 (Help) → ` +
        `Settings → Connectivity → enable "TallyPrime acts as Server" (port ` +
        `9000), and make sure a company is open.`
    );
  }
  return await res.text();
}

/**
 * Detect the company currently open/active in Tally.
 *
 * Primary: evaluate `$$CurrentCompany` via a Function export — this returns the
 * *active* company even when several are loaded. Fallback: list loaded companies;
 * if exactly one is loaded, use it. If neither works we throw, so the caller can
 * tell the user to open a company.
 */
export async function detectActiveCompany(): Promise<string> {
  // 1. $$CurrentCompany function export.
  try {
    const raw = await post(currentCompanyRequest());
    const name = firstTag(raw, "RESULT") ?? firstNonEmptyText(raw);
    if (name && name.trim()) return decodeXml(name.trim());
  } catch (err) {
    if (err instanceof TallyUnreachableError) throw err;
    // fall through to the collection fallback
  }

  // 2. Fallback: loaded-companies collection.
  const companies = await listLoadedCompanies();
  if (companies.length === 1) return companies[0];
  if (companies.length === 0) {
    throw new TallyUnreachableError(
      "No company is open in TallyPrime. Open the company you want to import, " +
        "then try again."
    );
  }
  // Several loaded and we couldn't determine the active one — surface the first
  // but the caller/UI should confirm which is intended.
  throw new AmbiguousCompanyError(companies);
}

/** Thrown when multiple companies are loaded and the active one is unknown. */
export class AmbiguousCompanyError extends Error {
  constructor(public companies: string[]) {
    super(
      `Multiple companies are loaded in Tally (${companies.join(
        ", "
      )}) and the active one could not be detected. Keep only the company you ` +
        `want to import open.`
    );
  }
}

/** Names of all companies currently loaded in Tally. */
export async function listLoadedCompanies(): Promise<string[]> {
  const raw = await post(
    collectionRequest("ImportHelperCompanies", "Company", ["Name", "Guid"])
  );
  return allTags(raw, "NAME").map(decodeXml);
}

/**
 * Pull the active company's masters + day book as raw XML. Returns three exports
 * (groups, ledgers, vouchers) the web app feeds straight into `parseTallyExport`.
 */
export async function pullCompanyData(company: string): Promise<PullResult> {
  const groups = await post(
    collectionRequest(
      "ImportHelperGroups",
      "Group",
      ["Name", "Parent", "Guid", "IsRevenue", "IsDeemedPositive"],
      company
    )
  );
  const ledgers = await post(
    collectionRequest(
      "ImportHelperLedgers",
      "Ledger",
      [
        "Name",
        "Parent",
        "Guid",
        "OpeningBalance",
        "ClosingBalance",
        "PartyGSTIN",
        "LedStateName",
        "IncomeTaxNumber",
      ],
      company
    )
  );
  const vouchers = await post(voucherCollectionRequest(company));

  // Detect Tally.NET remote access: the Day Book *report* export returns a
  // REMOTECMPINFO marker (and no vouchers) for a remote company, whereas a
  // locally-loaded company returns its day book. The collection export above
  // does not reveal remoteness, so we probe with the report.
  const remote = await isRemoteCompany(company);

  return { tallyCompany: company, xmls: [groups, ledgers, vouchers], remote };
}

/** Probe whether the active company is a remote (Tally.NET) company. */
async function isRemoteCompany(company: string): Promise<boolean> {
  try {
    const raw = await post(dayBookRequest(company));
    return /REMOTECMPINFO/i.test(raw);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// XML request builders (from the connector; unique collection names required)
// ---------------------------------------------------------------------------

function currentCompanyRequest(): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Function</TYPE>
    <ID>$$CurrentCompany</ID>
  </HEADER>
  <BODY>
    <DESC><FUNCPARAMLIST></FUNCPARAMLIST></DESC>
  </BODY>
</ENVELOPE>`;
}

/**
 * Build a Tally "Export Collection" request with an explicit FETCH list.
 *
 * IMPORTANT: `id` must NOT collide with a Tally built-in collection name (e.g.
 * "List of Ledgers"). When it does, Tally intermittently serves its built-in
 * collection which IGNORES the FETCH — so GUID/balances come back empty. Always
 * use a unique, app-prefixed name.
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

/** All vouchers for the company across its whole book (wide date range). */
function voucherCollectionRequest(companyName: string): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>ImportHelperVouchers</ID>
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
        <COLLECTION NAME="ImportHelperVouchers" ISMODIFY="No">
          <TYPE>Voucher</TYPE>
          <FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName, Amount, Guid, AlterID, Narration, AllLedgerEntries, AllInventoryEntries</FETCH>
        </COLLECTION>
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

/** Day Book report export — used to probe remote access (returns REMOTECMPINFO). */
function dayBookRequest(companyName: string): string {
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
        <SVFROMDATE>19800401</SVFROMDATE>
        <SVTODATE>20991231</SVTODATE>
      </STATICVARIABLES>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

// ---------------------------------------------------------------------------
// Tiny XML helpers (regex-based — enough to read a name out of a response;
// the bulk XML is passed to the web app unparsed)
// ---------------------------------------------------------------------------

function firstTag(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
  return m ? m[1] : null;
}

function allTags(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const v = m[1].trim();
    if (v) out.push(v);
  }
  return out;
}

/** First non-empty text node — a loose fallback for function-result envelopes. */
function firstNonEmptyText(xml: string): string | null {
  const stripped = xml.replace(/<[^>]*>/g, "\n");
  for (const line of stripped.split("\n")) {
    const t = line.trim();
    if (t) return t;
  }
  return null;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
