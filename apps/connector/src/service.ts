import { resolve } from "node:path";
import { logger } from "./logger.js";

/**
 * Windows service management via node-windows (Phase 3). Registers the connector
 * as an auto-starting background service so it runs on boot without a console.
 *
 * Two distribution shapes:
 *   • As a Node script bundle (dist/connector.cjs) — node-windows runs it with
 *     Node. This is what `--install-service` below does.
 *   • As a standalone .exe — the Inno Setup installer registers the exe directly
 *     with Windows `sc.exe` (no Node needed). See installer/tally-sync.iss.
 *
 * node-windows requires Administrator privileges to install/remove a service.
 */

const SERVICE_NAME = "TallySyncConnector";
const SERVICE_DESC =
  "Tally Sync connector — reads TallyPrime and syncs it to the cloud.";

/** Path to the script the service should run. */
function scriptPath(): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((process as any).pkg) return process.execPath; // running as the .exe
  return (
    process.env.CONNECTOR_SCRIPT ||
    resolve(process.cwd(), "dist", "connector.cjs")
  );
}

export async function installService(): Promise<void> {
  const { Service } = await import("node-windows");
  const svc = new Service({
    name: SERVICE_NAME,
    description: SERVICE_DESC,
    script: scriptPath(),
    workingDirectory: process.cwd(),
  });

  svc.on("install", () => {
    logger.info(`Service "${SERVICE_NAME}" installed; starting…`);
    svc.start();
  });
  svc.on("alreadyinstalled", () =>
    logger.warn(`Service "${SERVICE_NAME}" is already installed.`)
  );
  svc.on("start", () => logger.info(`Service "${SERVICE_NAME}" started.`));
  svc.on("error", (...a) => logger.error({ err: a }, "Service error"));

  logger.info(
    `Installing service to run: ${scriptPath()} (needs Administrator)`
  );
  svc.install();
}

export async function uninstallService(): Promise<void> {
  const { Service } = await import("node-windows");
  const svc = new Service({
    name: SERVICE_NAME,
    description: SERVICE_DESC,
    script: scriptPath(),
  });
  svc.on("uninstall", () =>
    logger.info(`Service "${SERVICE_NAME}" uninstalled.`)
  );
  svc.on("error", (...a) => logger.error({ err: a }, "Service error"));
  svc.uninstall();
}
