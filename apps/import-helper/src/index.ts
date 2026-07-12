/**
 * Tally Import Helper — a one-shot local bridge for the "Import Company Data"
 * flow. It does NOT sync, pair, or write back into Tally; it reads the currently
 * open company's masters + day book and serves them to the (authenticated) web
 * app over loopback, which drives the confirmation + import.
 *
 * Usage:
 *   (default)      start the local bridge server for the web app to call
 *   --status       print the detected active company and exit (Tally check)
 *   --pull         print pulled XML sizes (and dump to ./import-helper-dump/) and exit
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "./server.js";
import {
  detectActiveCompany,
  pullCompanyData,
  listLoadedCompanies,
} from "./tally.js";

const VERSION = process.env.HELPER_VERSION || "dev";

async function main() {
  const argv = process.argv.slice(2);

  if (argv.includes("--version")) {
    console.log(VERSION);
    return;
  }

  // --- Spike/diagnostic: verify Tally connectivity + detection from the CLI. ---
  if (argv.includes("--status")) {
    const loaded = await listLoadedCompanies();
    const active = await detectActiveCompany();
    console.log("Loaded companies:", loaded.join(", ") || "(none)");
    console.log("Detected active company:", active);
    return;
  }

  if (argv.includes("--pull")) {
    const active = await detectActiveCompany();
    console.log("Active company:", active);
    const { xmls, remote } = await pullCompanyData(active);
    const [groups, ledgers, vouchers] = xmls;
    console.log(
      `Pulled: groups ${groups.length} bytes, ledgers ${ledgers.length} bytes, ` +
        `vouchers ${vouchers.length} bytes`
    );
    if (remote) {
      console.log(
        "NOTE: remote (Tally.NET) company — masters only. Run on the host machine " +
          "for transaction history."
      );
    }
    // Dump so the pulled XML can be fed to parseTallyExport for validation.
    const dir = resolve("import-helper-dump");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "groups.xml"), groups);
    writeFileSync(resolve(dir, "ledgers.xml"), ledgers);
    writeFileSync(resolve(dir, "vouchers.xml"), vouchers);
    console.log(`Wrote raw XML to ${dir}`);
    return;
  }

  startServer();
}

main().catch((err) => {
  console.error("\n  " + (err instanceof Error ? err.message : String(err)) + "\n");
  process.exit(1);
});
