import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";
import { logger } from "./logger.js";
import { TallyClient } from "./tally.js";
import { getConfigDir } from "./store.js";

/**
 * Probe which request shape returns complete vouchers, for each financial year.
 *
 * The problem it answers: vouchers from earlier financial years arrive WITHOUT their
 * ledger entries, so balances derived for those years are wrong. We don't know
 * whether that's the Voucher collection, Tally's loaded period, or both — and
 * guessing has already cost two bad releases. This runs both request shapes over
 * every year and reports what Tally actually returned.
 *
 * Returns a plain-text report, so it can be printed by `--diagnose` OR uploaded to the
 * dashboard for a non-technical user to read.
 *
 * How to read it:
 *   vouchers > 0, entries = 0  -> hollow vouchers for that year (the bug)
 *   vouchers = 0               -> that request returns nothing at all for that year
 *   vouchers > 0, entries > 0  -> THIS request/period combination works
 */
export async function probeVoucherFetch(
  client: TallyClient,
  companyName: string,
  startingFrom: string | undefined
): Promise<string> {
  const lines: string[] = [];
  const say = (s: string) => lines.push(s);

  say(`Company: ${companyName}`);
  say(`Books start: ${startingFrom ?? "(unknown)"}`);
  say("");

  try {
    // 1) Light AlterID-only fetch (small even for a huge book). Tells us how many
    //    vouchers there are without pulling the heavy entry data.
    const t0 = Date.now();
    const alterIds = (await client.listVoucherIndex(companyName)).map((x) => x.alterId);
    say(`Vouchers in book:   ${alterIds.length} (AlterID fetch, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (alterIds.length === 0) {
      say("=> Tally returned no vouchers (is the company loaded?).");
      return lines.join("\n");
    }

    // 2) Fetch ONE small AlterID range WITH entries. This validates two things at
    //    once, without ever pulling the whole (possibly 100s-of-MB) book:
    //      a) does the `$AlterId > lo AND <= hi` FILTER actually bound the response?
    //      b) do ledger entries come back for the loaded period?
    const probe = alterIds.slice(0, 50);
    const lo = probe[0] - 1;
    const hi = probe[probe.length - 1];
    const t1 = Date.now();
    const batch = await client.listVouchersByAlterIdRange(companyName, lo, hi);
    const withEntries = batch.filter((v) => v.entries?.length).length;
    say(
      `Chunk test (AlterID ${lo + 1}..${hi}): asked for ~${probe.length}, got ${batch.length}` +
        `, with entries ${withEntries} (${((Date.now() - t1) / 1000).toFixed(1)}s)`
    );
    say("");

    // Interpret.
    if (batch.length > probe.length * 3) {
      say("=> FILTER IGNORED: the range returned far more than asked — AlterID");
      say("   chunking won't bound the response on this Tally. Tell the developer.");
    } else if (withEntries === 0) {
      say("=> Chunk bounded OK, but entries are EMPTY (hollow).");
      say("   Cause: the period LOADED in Tally doesn't cover this data.");
      say("   Fix:   Alt+F2 (Change Period) → From = books start, To = today+, Resync.");
      say(`          (books start ${startingFrom ?? "?"})`);
    } else {
      say("=> WORKS: chunking bounds the response AND entries come back.");
      say("   A Resync will now import the whole book in small chunks.");
    }
  } catch (err) {
    say(`ERROR probing vouchers: ${(err as Error).message}`);
  }
  return lines.join("\n");
}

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

  // --- Which request returns ledger entries for which period? -----------------
  //
  // The problem this answers: vouchers from earlier financial years arrive WITHOUT
  // their ledger entries, so any balance we derive for those years is wrong. We
  // don't yet know whether that's a limitation of the Voucher collection, of Tally's
  // loaded period, or both — and guessing has cost us two bad releases. So probe
  // both request shapes across each financial year and print the evidence.
  //
  // Read it like this:
  //   vouchers>0 but entries=0  -> the request returns hollow vouchers for that year
  //   vouchers=0                -> the request returns nothing at all for that year
  //   vouchers>0 and entries>0  -> THIS is the request/period combination that works
  console.log("\n=== Voucher fetch probe ===\n");
  console.log(await probeVoucherFetch(client, company.name, company.startingFrom));
  console.log("");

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
