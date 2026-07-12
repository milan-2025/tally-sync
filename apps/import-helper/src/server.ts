/**
 * The local bridge server. Runs on the Tally PC and lets the (authenticated)
 * web app read Tally through the browser:
 *
 *   GET /status  → { reachable, tallyCompany, loadedCompanies, error? }
 *   GET /pull    → { tallyCompany, xmls: [groups, ledgers, vouchers] }
 *
 * CORS is locked to the app origin(s) so a random website cannot silently probe
 * localhost and exfiltrate the user's Tally data. The web app then compares the
 * detected Tally company against the platform's active company and only imports
 * on explicit user confirmation.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  detectActiveCompany,
  pullCompanyData,
  listLoadedCompanies,
  TallyUnreachableError,
  AmbiguousCompanyError,
} from "./tally.js";

const PORT = Number(process.env.HELPER_PORT || 9099);

/**
 * Origins allowed to call the helper. The production app URL is baked in at
 * build time (APP_ORIGIN); localhost dev origins are always allowed.
 */
const BAKED_ORIGIN = (process.env.APP_ORIGIN || "").replace(/\/+$/, "");
const ALLOWED_ORIGINS = new Set(
  [
    BAKED_ORIGIN,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ].filter(Boolean)
);

function corsHeaders(origin: string | undefined): Record<string, string> {
  // Reflect the origin only if it is allow-listed (never a blanket "*").
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : "";
  const headers: Record<string, string> = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
  if (allow) headers["Access-Control-Allow-Origin"] = allow;
  return headers;
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  cors: Record<string, string>
) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...cors,
  });
  res.end(json);
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const cors = corsHeaders(req.headers.origin);
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);

  // CORS preflight.
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors);
    res.end();
    return;
  }

  // Friendly landing page when opened directly in a browser.
  if (url.pathname === "/" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", ...cors });
    res.end(
      "Tally Import Helper is running.\n" +
        "Leave this window open and return to the app to import your company."
    );
    return;
  }

  if (url.pathname === "/status" && req.method === "GET") {
    try {
      const tallyCompany = await detectActiveCompany();
      send(res, 200, { reachable: true, tallyCompany }, cors);
    } catch (err) {
      send(res, 200, statusError(err), cors);
    }
    return;
  }

  if (url.pathname === "/pull" && req.method === "GET") {
    try {
      const company = await detectActiveCompany();
      const result = await pullCompanyData(company);
      // result carries { tallyCompany, xmls, remote, voucherCount } so the web
      // app can warn on remote companies and default to a cutover snapshot.
      send(res, 200, { ok: true, ...result }, cors);
    } catch (err) {
      const e = statusError(err);
      send(res, 200, { ok: false, ...e }, cors);
    }
    return;
  }

  send(res, 404, { error: "Not found" }, cors);
}

/** Normalise a caught error into a status-response shape. */
function statusError(err: unknown): {
  reachable: boolean;
  tallyCompany: null;
  loadedCompanies?: string[];
  error: string;
} {
  if (err instanceof AmbiguousCompanyError) {
    return {
      reachable: true,
      tallyCompany: null,
      loadedCompanies: err.companies,
      error: err.message,
    };
  }
  if (err instanceof TallyUnreachableError) {
    return { reachable: false, tallyCompany: null, error: err.message };
  }
  return {
    reachable: false,
    tallyCompany: null,
    error: err instanceof Error ? err.message : "Unexpected error talking to Tally.",
  };
}

export function startServer(): void {
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      try {
        send(res, 500, { error: String(err) }, corsHeaders(req.headers.origin));
      } catch {
        /* response already sent */
      }
    });
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(
        `\n  Port ${PORT} is already in use. The helper may already be running.\n`
      );
      process.exit(1);
    }
    throw err;
  });

  // Bind to loopback only — never expose the helper beyond this machine.
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`\n  Tally Import Helper is running on http://127.0.0.1:${PORT}`);
    console.log("  Leave this window open, then go back to the app and click");
    console.log("  \"Connect to Tally\" on the Import Company Data screen.\n");
    if (BAKED_ORIGIN) console.log(`  Allowed app origin: ${BAKED_ORIGIN}`);
    console.log("  Press Ctrl+C to close when the import is done.\n");
  });
}
