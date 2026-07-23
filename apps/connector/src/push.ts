import axios, { AxiosError } from "axios";
import type {
  CompanyDTO,
  CompaniesReportRequest,
  CompaniesReportResponse,
  EntityType,
  GroupDTO,
  IngestResponse,
  LedgerDTO,
  VoucherDTO,
  PushPayload,
  ResyncProgress,
} from "@tally-sync/shared";
import type { Config } from "./config.js";
import { logger } from "./logger.js";

/**
 * Pushes a batch of DTOs to the cloud API. Outbound HTTPS only. Retries with
 * backoff on transient failure; a 401 means the device token is invalid/revoked
 * and (in Phase 2) triggers re-pairing.
 */

export class ReauthRequiredError extends Error {}

export async function pushBatch(
  cfg: Config,
  args: {
    companyGuid: string;
    companyName: string;
    entityType: EntityType;
    records: LedgerDTO[] | VoucherDTO[] | GroupDTO[];
    maxAlterId: number;
    /**
     * Ledger pushes on a full backfill: the date Tally's opening balances are
     * stated as at (start of its loaded period). MUST be forwarded — the server's
     * opening-basis guard and P&L reconciliation window (`closingFrom`) both key
     * off it. It was silently dropped here once (sync.ts passed it via an object
     * spread, which excess-property checks don't cover), which disabled that whole
     * protection chain and let a narrowed Tally period corrupt reconciliation.
     */
    openingAsOf?: string;
  }
): Promise<IngestResponse> {
  const payload: PushPayload = {
    tenantId: cfg.tenantId,
    companyGuid: args.companyGuid,
    companyName: args.companyName,
    entityType: args.entityType,
    records: args.records,
    maxAlterId: args.maxAlterId,
    ...(args.openingAsOf ? { openingAsOf: args.openingAsOf } : {}),
  };

  const url = `${cfg.apiBaseUrl.replace(/\/$/, "")}/api/ingest`;
  const maxAttempts = 4;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await axios.post<IngestResponse>(url, payload, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.deviceToken}`,
        },
        timeout: 30_000,
      });
      return res.data;
    } catch (err) {
      const e = err as AxiosError;
      const status = e.response?.status;

      if (status === 401) {
        throw new ReauthRequiredError(
          "Device token rejected (401). Re-pair this connector."
        );
      }
      if (attempt === maxAttempts) {
        logger.error(
          { status, err: e.message },
          `Push failed after ${maxAttempts} attempts`
        );
        throw err;
      }
      const backoff = 1000 * 2 ** (attempt - 1);
      logger.warn(
        { status, attempt, backoff },
        "Push failed, retrying with backoff"
      );
      await sleep(backoff);
    }
  }
  // Unreachable, but satisfies the type checker.
  throw new Error("pushBatch: exhausted retries");
}

/**
 * Report the Tally companies this connector can see and learn which one the
 * dashboard has selected as active. Best-effort — a failure here shouldn't
 * abort the sync cycle.
 */
export async function reportCompanies(
  cfg: Config,
  companies: CompanyDTO[]
): Promise<CompaniesReportResponse> {
  const url = `${cfg.apiBaseUrl.replace(/\/$/, "")}/api/companies`;
  const body: CompaniesReportRequest = { companies };
  try {
    const res = await axios.post<CompaniesReportResponse>(url, body, {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.deviceToken}`,
      },
      timeout: 30_000,
    });
    return res.data;
  } catch (err) {
    const e = err as AxiosError;
    if (e.response?.status === 401) {
      throw new ReauthRequiredError(
        "Device token rejected (401) while reporting companies."
      );
    }
    logger.warn({ err: e.message }, "Could not report companies (continuing)");
    return {
      activeCompanyGuid: null,
      resyncRequestedAt: null,
      diagnosticRequestedAt: null,
    };
  }
}

/**
 * Upload a Tally diagnostic report so the dashboard can display it. Used when the
 * dashboard requested a diagnostic — it means the person at the Tally PC never has to
 * open a terminal. Best-effort: a failure here must not break the sync loop.
 */
export async function uploadDiagnostic(
  cfg: Config,
  report: string
): Promise<boolean> {
  try {
    await axios.post(
      `${cfg.apiBaseUrl}/api/devices/diagnostics`,
      { report },
      {
        headers: { Authorization: `Bearer ${cfg.deviceToken}` },
        timeout: 30_000,
      }
    );
    return true;
  } catch (err) {
    logger.warn(
      { err: (err as Error).message },
      "Could not upload the diagnostic report (continuing)"
    );
    return false;
  }
}

/**
 * Lightweight liveness ping. Runs on its own timer, independent of the sync cycle, so
 * a long backfill can't make the connector look Offline. Best-effort.
 */
export async function sendHeartbeat(cfg: Config): Promise<void> {
  if (!cfg.deviceToken || !cfg.apiBaseUrl) return;
  try {
    await axios.post(
      `${cfg.apiBaseUrl.replace(/\/$/, "")}/api/devices/heartbeat`,
      {},
      { headers: { Authorization: `Bearer ${cfg.deviceToken}` }, timeout: 15_000 }
    );
  } catch {
    /* liveness is best-effort */
  }
}

/**
 * Post live resync progress so the dashboard can render a bar. Best-effort: a failure
 * here must never interrupt the resync itself.
 */
export async function uploadResyncProgress(
  cfg: Config,
  progress: ResyncProgress
): Promise<void> {
  try {
    await axios.post(`${cfg.apiBaseUrl}/api/devices/resync-progress`, progress, {
      headers: { Authorization: `Bearer ${cfg.deviceToken}` },
      timeout: 15_000,
    });
  } catch {
    /* progress is cosmetic — ignore upload failures */
  }
}

/**
 * After a full backfill, tell the server the COMPLETE set of current voucher GUIDs so
 * it can delete vouchers that were removed/cancelled in Tally (which we'd otherwise
 * keep forever, inflating balances). Best-effort. Skips an empty set as a safety.
 */
export async function pruneVouchers(
  cfg: Config,
  companyGuid: string,
  guids: string[],
  from: string,
  to: string
): Promise<number> {
  if (guids.length === 0 || !from || !to) return 0;
  try {
    const res = await axios.post(
      `${cfg.apiBaseUrl.replace(/\/$/, "")}/api/ingest/prune`,
      { companyGuid, guids, from, to },
      { headers: { Authorization: `Bearer ${cfg.deviceToken}` }, timeout: 60_000 }
    );
    return (res.data?.deleted as number) ?? 0;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "Voucher prune failed (continuing)");
    return 0;
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
