import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";
import { logger } from "./logger.js";
import { TallyClient } from "./tally.js";
import { getConfigDir } from "./store.js";

/**
 * `--diagnose`: reads TallyPrime and dumps the RAW XML responses to files, plus
 * the parsed counts and a few sample records. When ledgers/vouchers come back
 * empty despite Tally having data, these files show the actual XML structure so
 * the parser can be fixed precisely. Pushes nothing to the cloud.
 */
export async function runDiagnostics(cfg: Config): Promise<void> {
  const client = new TallyClient(cfg.tallyUrl);
  const dir = getConfigDir();

  console.log("\n=== Tally Sync — Diagnostics ===");
  console.log(`Tally URL: ${cfg.tallyUrl}`);
  console.log(`Output folder: ${dir}\n`);

  // Companies
  const companiesXml = await client.rawCompanies();
  writeFileSync(join(dir, "diag-companies.xml"), companiesXml, "utf8");
  const companies = await client.listCompanies();
  console.log(`Companies found: ${companies.length}`);
  companies.forEach((c) => console.log(`  • ${c.name}  (guid: ${c.guid || "—"})`));
  if (companies.length === 0) {
    console.log(
      "\nNo companies parsed. Make sure a company is open in TallyPrime.\n" +
        "See diag-companies.xml for the raw response."
    );
    return;
  }

  // Pick the company: configured GUID → first loaded.
  const company =
    (cfg.companyGuid && companies.find((c) => c.guid === cfg.companyGuid)) ||
    companies[0];
  console.log(`\nDiagnosing company: ${company.name}\n`);

  // Ledgers
  const ledgersXml = await client.rawLedgers(company.name);
  writeFileSync(join(dir, "diag-ledgers.xml"), ledgersXml, "utf8");
  const ledgers = await client.listLedgers(company.name);
  console.log(`Ledgers — raw XML bytes: ${ledgersXml.length}, parsed: ${ledgers.length}`);
  console.log("  sample:", JSON.stringify(ledgers.slice(0, 3), null, 2));

  // Vouchers
  const to = new Date();
  const from = company.startingFrom ? new Date(
    `${company.startingFrom.slice(0, 4)}-${company.startingFrom.slice(4, 6)}-${company.startingFrom.slice(6, 8)}T00:00:00Z`
  ) : new Date("2000-01-01T00:00:00Z");
  
  if (isNaN(from.getTime())) from.setTime(new Date("2000-01-01T00:00:00Z").getTime());

  const fmt = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
    
  const vouchersXml = await client.rawVouchers(company.name, fmt(from), fmt(to), 0);
  writeFileSync(join(dir, "diag-vouchers.xml"), vouchersXml, "utf8");
  const vouchers = await client.listVouchers(company.name, fmt(from), fmt(to), 0);
  console.log(
    `Vouchers — raw XML bytes: ${vouchersXml.length}, parsed: ${vouchers.length}`
  );
  console.log("  sample:", JSON.stringify(vouchers.slice(0, 3), null, 2));

  console.log(
    "\nWrote raw XML to:\n" +
      `  ${join(dir, "diag-companies.xml")}\n` +
      `  ${join(dir, "diag-ledgers.xml")}\n` +
      `  ${join(dir, "diag-vouchers.xml")}\n` +
      "\nIf parsed counts are 0 but the files contain data, send diag-ledgers.xml\n" +
      "and diag-vouchers.xml back — the parser can then be matched to your Tally.\n"
  );
  logger.info(
    { companies: companies.length, ledgers: ledgers.length, vouchers: vouchers.length },
    "Diagnostics complete"
  );
}
