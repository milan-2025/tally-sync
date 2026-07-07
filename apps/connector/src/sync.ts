import { readFile, writeFile } from "fs/promises";
import { resolve } from "path";
import type {
  CompanyDTO,
  LedgerDTO,
  VoucherDTO,
  WriteVoucherPayload,
} from "@tally-sync/shared";
import type { Config } from "./config.js";
import type { ImportResult } from "./tally.js";
import { logger } from "./logger.js";
import { pushBatch, reportCompanies } from "./push.js";
import { getConfigDir } from "./store.js";

/** Anything that can supply Tally data — the real client or the mock. */
export interface TallySource {
  ping(): Promise<boolean>;
  listCompanies(): Promise<CompanyDTO[]>;
  listLedgers(companyName: string): Promise<LedgerDTO[]>;
  listVouchers(
    companyName: string,
    fromDate: string,
    toDate: string
  ): Promise<VoucherDTO[]>;
  importVoucher(
    companyName: string,
    payload: WriteVoucherPayload
  ): Promise<ImportResult>;
}

interface LocalSyncState {
  ledgerAlterId: number;
  voucherAlterId: number;
  /** The `resyncRequestedAt` value we last acted on, so a request fires once. */
  lastResyncAck?: string;
}

const STATE_FILE = resolve(getConfigDir(), ".sync-state.json");

async function loadState(): Promise<LocalSyncState> {
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ledgerAlterId: Number(parsed.ledgerAlterId) || 0,
      voucherAlterId: Number(parsed.voucherAlterId) || 0,
      lastResyncAck:
        typeof parsed.lastResyncAck === "string"
          ? parsed.lastResyncAck
          : undefined,
    };
  } catch {
    return { ledgerAlterId: 0, voucherAlterId: 0 };
  }
}

async function saveState(state: LocalSyncState): Promise<void> {
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

/**
 * Resolve which company to sync. Precedence:
 *   1. An explicit COMPANY_GUID in the connector config (hard override).
 *   2. The company the dashboard selected as active (reported back by the API).
 *   3. The first loaded company (so it works out of the box).
 * The full list is reported to the API so it shows up in the dashboard.
 */
async function resolveCompany(
  source: TallySource,
  cfg: Config
): Promise<{ company: CompanyDTO; resyncRequestedAt: string | null }> {
  const companies = await source.listCompanies();
  if (companies.length === 0) {
    throw new Error("No company is loaded in Tally. Open one and retry.");
  }

  // Report the loaded companies to the API (also honors dashboard selection and
  // learns whether a resync has been requested from the dashboard).
  const { activeCompanyGuid, resyncRequestedAt } = await reportCompanies(
    cfg,
    companies
  );

  const pick = (): CompanyDTO => {
    // Explicit override wins — but if it isn't among the loaded companies, don't
    // abort the whole sync; fall back so data still flows.
    if (cfg.companyGuid) {
      const match = companies.find((c) => c.guid === cfg.companyGuid);
      if (match) return match;
      logger.warn(
        {
          configuredGuid: cfg.companyGuid,
          loaded: companies.map((c) => c.name),
        },
        "Configured company not among loaded companies; falling back."
      );
    }
    // Dashboard's active selection, else the first loaded company.
    if (activeCompanyGuid) {
      const match = companies.find((c) => c.guid === activeCompanyGuid);
      if (match) return match;
    }
    return companies[0];
  };

  return { company: pick(), resyncRequestedAt };
}

function tallyDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

/** Highest AlterID among a set of records (0 if none). */
function maxAlterIdOf(records: { alterId: number }[]): number {
  return records.reduce((m, r) => Math.max(m, r.alterId || 0), 0);
}

/** Run one full sync cycle. Returns a small summary for logging. */
export async function runSyncCycle(source: TallySource, cfg: Config) {
  const { company, resyncRequestedAt } = await resolveCompany(source, cfg);
  const state = await loadState();

  // Honor a dashboard-requested resync: zero the watermarks once for a full
  // reload, then record the ack so the same request never fires again. Safe —
  // ingest upserts by GUID, so a full reload never duplicates.
  if (resyncRequestedAt && resyncRequestedAt !== state.lastResyncAck) {
    logger.info(
      { resyncRequestedAt, previousAck: state.lastResyncAck },
      "Resync requested from dashboard; forcing a full reload"
    );
    state.ledgerAlterId = 0;
    state.voucherAlterId = 0;
    state.lastResyncAck = resyncRequestedAt;
  }

  logger.info(
    { company: company.name, state },
    "Starting sync cycle"
  );

  // --- Ledgers (full load on first sync, delta by AlterID afterwards) ---
  const allLedgers = await source.listLedgers(company.name);
  // A stored watermark that sits above every AlterID Tally now reports is
  // poisoned — e.g. left behind by an older parser that mis-read AlterID, or a
  // company whose voucher AlterIDs are genuinely lower. Reset it to 0 so this
  // cycle re-loads everything and re-establishes a correct watermark, instead of
  // silently starving the delta forever. Upserts are keyed by GUID, so a full
  // reload never duplicates.
  if (
    state.ledgerAlterId > 0 &&
    allLedgers.length > 0 &&
    maxAlterIdOf(allLedgers) < state.ledgerAlterId
  ) {
    logger.warn(
      { watermark: state.ledgerAlterId, maxSeen: maxAlterIdOf(allLedgers) },
      "Ledger watermark is ahead of all records; resetting for a full reload"
    );
    state.ledgerAlterId = 0;
  }
  const firstLedgerSync = state.ledgerAlterId === 0;
  const newLedgers = firstLedgerSync
    ? allLedgers // initial full load — don't rely on AlterID being present
    : allLedgers.filter((l) => l.alterId > state.ledgerAlterId);
  logger.info(
    {
      company: company.name,
      fetched: allLedgers.length,
      toSync: newLedgers.length,
      firstSync: firstLedgerSync,
    },
    "Ledgers"
  );
  if (newLedgers.length > 0) {
    const maxAlterId = Math.max(0, ...newLedgers.map((l) => l.alterId));
    const res = await pushBatch(cfg, {
      companyGuid: company.guid,
      companyName: company.name,
      entityType: "ledger",
      records: newLedgers,
      maxAlterId,
    });
    state.ledgerAlterId = Math.max(state.ledgerAlterId, maxAlterId);
    logger.info({ pushed: newLedgers.length, ...res }, "Synced ledgers");
  } else if (allLedgers.length === 0) {
    logger.warn(
      "Tally returned 0 ledgers. Check the correct company is loaded/selected and has data."
    );
  } else {
    logger.info("No new/changed ledgers");
  }

  // --- Vouchers (delta by AlterID, bounded by a moving date window) ---
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - cfg.voucherLookbackDays);
  const allVouchers = await source.listVouchers(
    company.name,
    tallyDate(from),
    tallyDate(to)
  );
  // Same poisoned-watermark guard as ledgers (see above). Only fires when the
  // window returned vouchers, so an empty date window never triggers a reset.
  if (
    state.voucherAlterId > 0 &&
    allVouchers.length > 0 &&
    maxAlterIdOf(allVouchers) < state.voucherAlterId
  ) {
    logger.warn(
      { watermark: state.voucherAlterId, maxSeen: maxAlterIdOf(allVouchers) },
      "Voucher watermark is ahead of all records; resetting for a full reload"
    );
    state.voucherAlterId = 0;
  }
  const firstVoucherSync = state.voucherAlterId === 0;
  const newVouchers = firstVoucherSync
    ? allVouchers
    : allVouchers.filter((v) => v.alterId > state.voucherAlterId);
  logger.info(
    {
      fetched: allVouchers.length,
      toSync: newVouchers.length,
      firstSync: firstVoucherSync,
    },
    "Vouchers"
  );
  if (newVouchers.length > 0) {
    const maxAlterId = Math.max(0, ...newVouchers.map((v) => v.alterId));
    const res = await pushBatch(cfg, {
      companyGuid: company.guid,
      companyName: company.name,
      entityType: "voucher",
      records: newVouchers,
      maxAlterId,
    });
    state.voucherAlterId = Math.max(state.voucherAlterId, maxAlterId);
    logger.info({ pushed: newVouchers.length, ...res }, "Synced vouchers");
  } else {
    logger.info("No new/changed vouchers");
  }

  await saveState(state);
  return {
    company: company.name,
    ledgers: newLedgers.length,
    vouchers: newVouchers.length,
  };
}
