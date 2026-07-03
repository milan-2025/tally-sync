import "dotenv/config";

/**
 * Connector configuration.
 *
 * Phase 1 reads everything from a local `.env`. There is no org-specific data
 * baked in — the same code works for any customer; identity comes from the
 * device token (and, in Phase 2, pairing). `tenantId` here is a convenience the
 * server always re-derives from the token.
 */
export interface Config {
  apiBaseUrl: string;
  deviceToken: string;
  tenantId: string;
  companyGuid: string | null; // null = auto-pick the first loaded company
  tallyUrl: string;
  syncCron: string;
  voucherLookbackDays: number;
  mock: boolean;
}

export function loadConfig(argv: string[] = process.argv.slice(2)): Config {
  const mock = argv.includes("--mock");

  // Note: deviceToken/tenantId may be empty here — they can also come from the
  // local store (after pairing) or from a `--pair <code>` run. Credential
  // resolution happens in index.ts.
  const cfg: Config = {
    // Empty when unset; index.ts fills it from the local store (chosen during
    // setup) or the localhost default. This lets a paired connector remember
    // which cloud URL to talk to.
    apiBaseUrl: process.env.API_BASE_URL || "",
    deviceToken: process.env.DEVICE_TOKEN || "",
    tenantId: process.env.TENANT_ID || "",
    companyGuid: process.env.COMPANY_GUID || null,
    tallyUrl: process.env.TALLY_URL || "http://localhost:9000",
    syncCron: process.env.SYNC_CRON || "*/2 * * * *",
    voucherLookbackDays: Number(process.env.VOUCHER_LOOKBACK_DAYS || 90),
    mock,
  };
  return cfg;
}

/** Parse a `--pair <code>` argument (or PAIRING_CODE env) if present. */
export function getPairingCode(argv: string[] = process.argv.slice(2)): string | null {
  const idx = argv.indexOf("--pair");
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return process.env.PAIRING_CODE || null;
}
