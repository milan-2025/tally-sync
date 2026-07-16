import cron from "node-cron";
import { loadConfig, getPairingCode, type Config } from "./config.js";
import { logger } from "./logger.js";
import { TallyClient } from "./tally.js";
import { MockTallyClient } from "./mock.js";
import { runSyncCycle, type TallySource } from "./sync.js";
import { processCommands } from "./commands.js";
import { ReauthRequiredError, sendHeartbeat } from "./push.js";
import { pairWithCode } from "./pairing.js";
import { loadStore, clearToken } from "./store.js";
import { runSetup } from "./setup.js";
import { runDiagnostics } from "./diagnose.js";
import { installService, uninstallService } from "./service.js";

/**
 * Resolve the device token. Precedence:
 *   1. `--pair <code>` / PAIRING_CODE → redeem now and persist.
 *   2. Stored token from a previous pairing (.connector-config.json).
 *   3. DEVICE_TOKEN from .env (Phase 1 static-token fallback).
 * Mutates cfg in place with the resolved token + tenantId.
 */
async function resolveCredentials(cfg: Config): Promise<boolean> {
  const code = getPairingCode();
  if (code) {
    logger.info("Pairing code provided; redeeming…");
    const { deviceToken, tenantId } = await pairWithCode(cfg.apiBaseUrl, code);
    cfg.deviceToken = deviceToken;
    cfg.tenantId = tenantId;
    return true;
  }

  const store = loadStore();
  if (store.deviceToken) {
    cfg.deviceToken = store.deviceToken;
    cfg.tenantId = store.tenantId || cfg.tenantId;
    logger.info("Using stored device token from a previous pairing");
    return true;
  }

  if (cfg.deviceToken) {
    logger.info("Using DEVICE_TOKEN from .env");
    return true;
  }

  logger.error(
    "No device token. Pair this connector first:\n" +
      "  1. In the dashboard → Connectors → Generate pairing code.\n" +
      "  2. Run:  npm run dev -w apps/connector -- --pair <CODE>"
  );
  return false;
}

const VERSION = process.env.CONNECTOR_VERSION || "dev";

async function main() {
  const cfg = loadConfig();
  const argv = process.argv.slice(2);
  const runOnce = argv.includes("--once");

  // --- Subcommands (Phase 3) ---
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(`Tally Sync connector v${VERSION}`);
    process.exit(0);
  }
  if (argv.includes("--setup")) {
    await runSetup(cfg);
    process.exit(0);
  }
  if (argv.includes("--diagnose")) {
    // Resolve the API URL / company from the store if paired (optional).
    const s = loadStore();
    if (!cfg.apiBaseUrl) cfg.apiBaseUrl = s.apiBaseUrl || cfg.apiBaseUrl;
    if (!cfg.companyGuid && s.companyGuid) cfg.companyGuid = s.companyGuid;
    await runDiagnostics(cfg);
    process.exit(0);
  }
  if (argv.includes("--install-service")) {
    await installService();
    return;
  }
  if (argv.includes("--uninstall-service")) {
    await uninstallService();
    return;
  }

  // Resolve the cloud API URL: explicit env wins, else the value chosen during
  // setup (persisted in the store), else localhost for dev.
  const store = loadStore();
  if (!cfg.apiBaseUrl) {
    cfg.apiBaseUrl = store.apiBaseUrl || "http://localhost:3000";
  }

  if (!(await resolveCredentials(cfg))) process.exit(1);

  // Honor a company chosen during setup (stored locally) unless env overrides it.
  if (!cfg.companyGuid && store.companyGuid) cfg.companyGuid = store.companyGuid;

  const source: TallySource = cfg.mock
    ? new MockTallyClient()
    : new TallyClient(cfg.tallyUrl);

  logger.info(
    {
      version: VERSION,
      mode: cfg.mock ? "MOCK" : "TALLY",
      tally: cfg.mock ? "n/a" : cfg.tallyUrl,
      api: cfg.apiBaseUrl,
      cron: cfg.syncCron,
    },
    "Tally Sync connector starting"
  );

  // Connectivity check. When running as a background task the connector starts
  // at boot — before TallyPrime is up — so we must NOT exit here; we warn and let
  // the loop keep retrying, and it starts syncing the moment Tally comes online.
  // Only `--once` (a manual one-shot) exits on failure.
  if (!cfg.mock) {
    const ok = await source.ping();
    if (!ok) {
      logger.warn(
        "TallyPrime is not reachable yet. Will keep retrying every cycle. " +
          "In Tally: F1 (Help) → Settings → Advanced Configuration → enable the " +
          "HTTP server (port 9000) and load a company."
      );
      if (runOnce) process.exit(1);
    } else {
      logger.info("Connected to TallyPrime");
    }
  }

  // Independent liveness ping every 60s. A sync cycle can run for minutes on a large
  // company (or the very first cycle, which happens BEFORE cron is scheduled below),
  // during which the cycle sends nothing — so without this the dashboard would show
  // the connector as Offline even though it's alive and working. Runs regardless of
  // sync progress (it only stalls if the event loop is truly blocked).
  await sendHeartbeat(cfg);
  const heartbeat = setInterval(() => {
    void sendHeartbeat(cfg);
  }, 60_000);
  heartbeat.unref?.();

  let stop = false;
  const runCycle = async () => {
    try {
      // Apply any queued writes first, then read-sync so new records flow back.
      await processCommands(source, cfg);
      const summary = await runSyncCycle(source, cfg);
      logger.info(summary, "Sync cycle complete");
    } catch (err) {
      if (err instanceof ReauthRequiredError) {
        logger.error(
          err.message +
            " Clearing stored token — re-pair with:  npm run dev -w apps/connector -- --pair <CODE>"
        );
        clearToken();
        stop = true; // stop the loop; a new pairing is required
      } else {
        logger.error({ err: (err as Error).message }, "Sync cycle failed");
      }
    }
  };

  await runCycle();

  if (runOnce || stop) {
    logger.info(
      runOnce ? "--once specified; exiting after first cycle" : "Exiting; re-pair required"
    );
    process.exit(stop ? 1 : 0);
  }

  const task = cron.schedule(cfg.syncCron, async () => {
    if (stop) {
      task.stop();
      process.exit(1);
    }
    await runCycle();
  });
  logger.info(`Scheduled sync on "${cfg.syncCron}". Press Ctrl+C to stop.`);
}

main().catch((err) => {
  logger.error({ err: (err as Error).message }, "Fatal error");
  process.exit(1);
});
