import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { type Config, getPairingCode } from "./config.js";
import { logger } from "./logger.js";
import { TallyClient } from "./tally.js";
import { MockTallyClient } from "./mock.js";
import type { TallySource } from "./sync.js";
import { pairWithCode } from "./pairing.js";
import { reportCompanies } from "./push.js";
import { loadStore, saveStore } from "./store.js";

/**
 * First-run setup (Phase 3). Two modes:
 *
 *   • Scriptable / silent — a code is supplied via `--pair <code>` or
 *     PAIRING_CODE (this is how the installer runs it). No prompts: it redeems,
 *     tests Tally, auto-selects the company (COMPANY_GUID or the first loaded),
 *     and exits.
 *
 *   • Interactive — no code supplied and a TTY is attached: it walks the user
 *     through API URL, pairing code, and company choice.
 */
export async function runSetup(cfg: Config): Promise<void> {
  const presetCode = getPairingCode();
  const interactive = !!input.isTTY && !presetCode;

  const rl = interactive ? readline.createInterface({ input, output }) : null;
  const ask = async (q: string, def?: string) => {
    if (!rl) return def || "";
    const a = await rl.question(def ? `${q} [${def}]: ` : `${q}: `);
    return a.trim() || def || "";
  };

  try {
    console.log("\n===============================================");
    console.log("  Tally Sync — Connector Setup");
    console.log("===============================================\n");

    // 1. API URL — default to a previously saved value, then localhost.
    const urlDefault =
      cfg.apiBaseUrl || loadStore().apiBaseUrl || "http://localhost:3000";
    cfg.apiBaseUrl = await ask("Cloud API URL", urlDefault);
    saveStore({ apiBaseUrl: cfg.apiBaseUrl });

    // 2. Pairing
    const store = loadStore();
    if (presetCode) {
      await pairOnce(cfg, presetCode);
    } else if (store.deviceToken && interactive) {
      const reuse = (
        await ask("This connector is already paired. Re-pair? (y/N)", "N")
      ).toLowerCase();
      if (reuse === "y") await pairInteractive(cfg, ask);
      else {
        cfg.deviceToken = store.deviceToken;
        cfg.tenantId = store.tenantId || cfg.tenantId;
      }
    } else if (store.deviceToken) {
      cfg.deviceToken = store.deviceToken;
      cfg.tenantId = store.tenantId || cfg.tenantId;
      console.log("Using the existing paired device token.");
    } else {
      await pairInteractive(cfg, ask);
    }

    // 3. Tally connectivity
    const source: TallySource = cfg.mock
      ? new MockTallyClient()
      : new TallyClient(cfg.tallyUrl);

    if (!cfg.mock) {
      process.stdout.write(`\nTesting TallyPrime at ${cfg.tallyUrl} … `);
      const ok = await source.ping();
      console.log(ok ? "connected ✓" : "NOT reachable ✗");
      if (!ok) {
        console.log(
          "  Enable it in Tally: F1 (Help) → Settings → Advanced Configuration →\n" +
            "  turn on the HTTP server (port 9000) and load a company. Setup will\n" +
            "  finish; the connector starts syncing once Tally is reachable."
        );
      }
    }

    // 4. Company selection
    try {
      const companies = await source.listCompanies();
      if (companies.length === 0) {
        console.log("\nNo companies loaded in Tally yet — skipping selection.");
      } else {
        let chosen = companies[0];
        if (cfg.companyGuid) {
          chosen = companies.find((c) => c.guid === cfg.companyGuid) ?? chosen;
        } else if (interactive && companies.length > 1) {
          console.log("\nLoaded companies:");
          companies.forEach((c, i) => console.log(`  ${i + 1}. ${c.name}`));
          let idx = NaN;
          while (Number.isNaN(idx) || idx < 1 || idx > companies.length) {
            idx = Number(
              await ask(`Choose a company to sync (1-${companies.length})`, "1")
            );
          }
          chosen = companies[idx - 1];
        }
        saveStore({ companyGuid: chosen.guid, companyName: chosen.name });
        console.log(`\nSyncing company: ${chosen.name}`);
      }
      await reportCompanies(cfg, companies).catch(() => null);
    } catch (err) {
      logger.warn(
        { err: (err as Error).message },
        "Could not list companies during setup (Tally may be offline)"
      );
    }

    console.log("\n✅ Setup complete. The connector will sync on its schedule.");
    console.log(
      "   Run it now:            tally-sync-connector.exe\n" +
        "   Install as a service:  tally-sync-connector.exe --install-service\n"
    );
  } finally {
    rl?.close();
  }
}

/** Redeem a known code once; throw on failure (scriptable path). */
async function pairOnce(cfg: Config, code: string): Promise<void> {
  const { deviceToken, tenantId } = await pairWithCode(cfg.apiBaseUrl, code);
  cfg.deviceToken = deviceToken;
  cfg.tenantId = tenantId;
  console.log("Paired successfully ✓");
}

/** Prompt for a code, up to 3 attempts (interactive path). */
async function pairInteractive(
  cfg: Config,
  ask: (q: string, def?: string) => Promise<string>
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await ask("\nEnter the pairing code from your dashboard");
    if (!code) continue;
    try {
      await pairOnce(cfg, code);
      return;
    } catch (err) {
      console.log(`  ${(err as Error).message}`);
      if (attempt < 2) console.log("  Please try again.");
    }
  }
  throw new Error("Pairing failed after 3 attempts. Re-run setup with a fresh code.");
}
