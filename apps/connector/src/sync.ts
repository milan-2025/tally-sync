import { readFile, writeFile } from "fs/promises";
import { resolve } from "path";
import type {
  CompanyDTO,
  GroupDTO,
  LedgerDTO,
  VoucherDTO,
  WriteLedgerPayload,
  WriteVoucherPayload,
} from "@tally-sync/shared";
import type { Config } from "./config.js";
import type { ImportResult } from "./tally.js";
import { logger } from "./logger.js";
import {
  pushBatch,
  reportCompanies,
  uploadDiagnostic,
  uploadResyncProgress,
  pruneVouchers,
} from "./push.js";
import { TallyClient } from "./tally.js";
import { probeVoucherFetch } from "./diagnose.js";
import { getConfigDir } from "./store.js";

/** Anything that can supply Tally data — the real client or the mock. */
export interface TallySource {
  ping(): Promise<boolean>;
  listCompanies(): Promise<CompanyDTO[]>;
  listGroups(companyName: string): Promise<GroupDTO[]>;
  listLedgers(companyName: string): Promise<LedgerDTO[]>;
  listVouchers(
    companyName: string,
    fromDate: string,
    toDate: string,
    alterId: number
  ): Promise<VoucherDTO[]>;
  /**
   * Vouchers for a date window, complete with ledger entries — used by the history
   * backfill. See TallyClient.listVouchersByDate for why the collection can't do this.
   */
  listVouchersByDate(
    companyName: string,
    fromDate: string,
    toDate: string
  ): Promise<VoucherDTO[]>;
  /**
   * Every voucher's GUID + AlterID + date (no entries), ascending — plans the chunked
   * backfill and scopes the prune. Covers only Tally's currently LOADED period, so the
   * dates tell callers which window this result is authoritative for.
   */
  listVoucherIndex(
    companyName: string
  ): Promise<{ guid: string; alterId: number; date: string }[]>;
  /** Vouchers with AlterID in (lo, hi], WITH entries — one chunk of the backfill. */
  listVouchersByAlterIdRange(
    companyName: string,
    loAlterId: number,
    hiAlterId: number
  ): Promise<VoucherDTO[]>;
  importVoucher(
    companyName: string,
    payload: WriteVoucherPayload,
    action?: "Create" | "Alter"
  ): Promise<ImportResult>;
  importLedger(
    companyName: string,
    payload: WriteLedgerPayload
  ): Promise<ImportResult>;
}

/** Per-company delta watermarks. Group, master and voucher AlterIDs are independent. */
interface CompanySyncState {
  groupAlterId: number;
  ledgerAlterId: number;
  voucherAlterId: number;
}

interface LocalSyncState {
  /** Watermarks keyed by company GUID — the connector syncs every company. */
  companies: Record<string, CompanySyncState>;
  /** The `resyncRequestedAt` value we last acted on, so a request fires once. */
  lastResyncAck?: string;
  /** The `diagnosticRequestedAt` we last acted on, so a request runs once. */
  lastDiagnosticAck?: string;
}

const STATE_FILE = resolve(getConfigDir(), ".sync-state.json");

async function loadState(): Promise<LocalSyncState> {
  try {
    const parsed = JSON.parse(await readFile(STATE_FILE, "utf8"));
    const companies: Record<string, CompanySyncState> = {};
    // New per-company shape.
    if (parsed.companies && typeof parsed.companies === "object") {
      for (const [guid, s] of Object.entries(parsed.companies)) {
        const cs = s as {
          groupAlterId?: unknown;
          ledgerAlterId?: unknown;
          voucherAlterId?: unknown;
        };
        companies[guid] = {
          groupAlterId: Number(cs?.groupAlterId) || 0,
          ledgerAlterId: Number(cs?.ledgerAlterId) || 0,
          voucherAlterId: Number(cs?.voucherAlterId) || 0,
        };
      }
    }
    // Old flat single-company shape is intentionally dropped: each company simply
    // full-loads once (safe — ingest upserts by GUID). No migration needed.
    return {
      companies,
      lastResyncAck:
        typeof parsed.lastResyncAck === "string" ? parsed.lastResyncAck : undefined,
      lastDiagnosticAck:
        typeof parsed.lastDiagnosticAck === "string"
          ? parsed.lastDiagnosticAck
          : undefined,
    };
  } catch {
    return { companies: {} };
  }
}

async function saveState(state: LocalSyncState): Promise<void> {
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

/** Get (or create) the watermark record for a company. */
function companyState(state: LocalSyncState, guid: string): CompanySyncState {
  let cs = state.companies[guid];
  if (!cs) {
    cs = { groupAlterId: 0, ledgerAlterId: 0, voucherAlterId: 0 };
    state.companies[guid] = cs;
  }
  return cs;
}


/** Highest AlterID among a set of records (0 if none). */
function maxAlterIdOf(records: { alterId: number }[]): number {
  return records.reduce((m, r) => Math.max(m, r.alterId || 0), 0);
}

/**
 * Sync one company's ledgers + vouchers, advancing its watermarks in place.
 *
 * `onPhase` (optional) is called as each stage finishes so a resync can report live
 * progress. It's only wired up during a dashboard-requested resync; normal cycles
 * pass nothing and pay no cost.
 */
async function syncCompany(
  source: TallySource,
  cfg: Config,
  company: CompanyDTO,
  cstate: CompanySyncState,
  onPhase?: (
    phase: "accounts" | "transactions",
    counts: { ledgers: number; vouchers: number }
  ) => Promise<void>
): Promise<{ groups: number; ledgers: number; vouchers: number }> {
  const firstVoucherSync = cstate.voucherAlterId === 0;

  /**
   * On a full backfill, read the voucher index UP FRONT so we know which window Tally
   * is actually serving before we touch anything. Its earliest date is the basis for
   * the opening balances Tally will report (it states them as at the start of the
   * loaded period), and it also plans the chunked pull and scopes the prune.
   *
   * On a delta cycle we skip it: the basis is unknown, so openings are left alone
   * rather than being redefined by whatever period happens to be open in Tally.
   */
  const voucherIndex = firstVoucherSync
    ? await source.listVoucherIndex(company.name)
    : null;
  const coveredDates = (voucherIndex ?? [])
    .map((x) => x.date)
    .filter(Boolean)
    .sort();
  const openingAsOf = coveredDates[0];

  // --- Groups (delta by AlterID; used to classify ledgers by nature) ---
  const allGroups = await source.listGroups(company.name);
  if (
    cstate.groupAlterId > 0 &&
    allGroups.length > 0 &&
    maxAlterIdOf(allGroups) < cstate.groupAlterId
  ) {
    cstate.groupAlterId = 0;
  }
  const newGroups =
    cstate.groupAlterId === 0
      ? allGroups
      : allGroups.filter((g) => g.alterId > cstate.groupAlterId);
  if (newGroups.length > 0) {
    const maxAlterId = Math.max(0, ...newGroups.map((g) => g.alterId));
    const res = await pushBatch(cfg, {
      companyGuid: company.guid,
      companyName: company.name,
      entityType: "group",
      records: newGroups,
      maxAlterId,
    });
    cstate.groupAlterId = Math.max(cstate.groupAlterId, maxAlterId);
    logger.info({ company: company.name, pushed: newGroups.length, ...res }, "Synced groups");
  }

  // --- Ledgers (full load on first sync, delta by AlterID afterwards) ---
  const allLedgers = await source.listLedgers(company.name);
  // A stored watermark above every AlterID Tally now reports is poisoned (old
  // parser, or genuinely lower AlterIDs). Reset it so we re-load rather than
  // silently starve the delta. Upserts are keyed by GUID, so no duplicates.
  if (
    cstate.ledgerAlterId > 0 &&
    allLedgers.length > 0 &&
    maxAlterIdOf(allLedgers) < cstate.ledgerAlterId
  ) {
    logger.warn(
      {
        company: company.name,
        watermark: cstate.ledgerAlterId,
        maxSeen: maxAlterIdOf(allLedgers),
      },
      "Ledger watermark is ahead of all records; resetting for a full reload"
    );
    cstate.ledgerAlterId = 0;
  }
  const firstLedgerSync = cstate.ledgerAlterId === 0;
  const newLedgers = firstLedgerSync
    ? allLedgers
    : allLedgers.filter((l) => l.alterId > cstate.ledgerAlterId);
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
      // Only set on a full backfill, where we know the window Tally served and
      // therefore what its opening balances are stated as at. Omitted on deltas so
      // the server leaves existing openings (and their basis) untouched.
      ...(openingAsOf ? { openingAsOf } : {}),
    });
    cstate.ledgerAlterId = Math.max(cstate.ledgerAlterId, maxAlterId);
    logger.info({ company: company.name, pushed: newLedgers.length, ...res }, "Synced ledgers");
  } else if (allLedgers.length === 0) {
    logger.warn({ company: company.name }, "Tally returned 0 ledgers for this company.");
  }

  // Accounts (groups + ledgers) done; transactions next — the long part.
  await onPhase?.("accounts", { ledgers: newLedgers.length, vouchers: 0 });

  // --- Vouchers (delta by AlterID, chunked on first run) ---
  let totalNewVouchers = 0;

  if (firstVoucherSync) {
    /**
     * Initial backfill, CHUNKED BY ALTERID.
     *
     * The Voucher collection ignores SVFROMDATE/SVTODATE and returns the ENTIRE book
     * in one response — hundreds of MB for a large company, which times out or OOMs
     * the connector. It DOES honor a FILTER formula though (the delta sync proves
     * this), so we:
     *   1. fetch just the AlterIDs (tiny — no ledger entries),
     *   2. slice them into fixed-size groups,
     *   3. pull each group's full vouchers via `$AlterId > lo AND <= hi`.
     * Each response is bounded to CHUNK vouchers, so memory and time stay flat
     * regardless of book size.
     *
     * (Entries still only populate for the period LOADED in Tally — chunking fixes
     * the SIZE, not that. The reconciliation gate hides derived figures until the
     * data is complete, so a too-narrow period never yields a wrong number.)
     */
    const CHUNK = Number(process.env.VOUCHER_CHUNK || 200);
    const index = voucherIndex ?? [];
    const alterIds = index.map((x) => x.alterId);
    logger.info(
      { company: company.name, vouchers: index.length, chunk: CHUNK },
      "Backfill: planning chunked voucher pull"
    );

    for (let i = 0; i < alterIds.length; i += CHUNK) {
      const slice = alterIds.slice(i, i + CHUNK);
      // (lo, hi]: lo is just below the first id in the slice, hi is the last.
      const lo = slice[0] - 1;
      const hi = slice[slice.length - 1];
      const batch = await source.listVouchersByAlterIdRange(company.name, lo, hi);
      if (batch.length === 0) continue;

      const maxAlterId = Math.max(0, ...batch.map((v) => v.alterId));
      const res = await pushBatch(cfg, {
        companyGuid: company.guid,
        companyName: company.name,
        entityType: "voucher",
        records: batch,
        maxAlterId,
      });
      // Advance the watermark only at the very end (below) — mid-backfill we must
      // NOT raise it, or a crash would leave the rest permanently skipped.
      const withEntries = batch.filter((v) => v.entries?.length).length;
      totalNewVouchers += batch.length;
      logger.info(
        {
          company: company.name,
          chunk: `${i + 1}-${i + slice.length}/${alterIds.length}`,
          pushed: batch.length,
          withEntries,
          hollow: batch.length - withEntries,
          ...res,
        },
        "Backfilled voucher chunk"
      );
      // Report progress after each chunk so the dashboard bar advances.
      await onPhase?.("transactions", {
        ledgers: newLedgers.length,
        vouchers: totalNewVouchers,
      });
    }

    // Prune vouchers deleted/cancelled in Tally — ONLY within the window this fetch
    // actually covered.
    //
    // Tally returns just the vouchers in its CURRENTLY LOADED PERIOD (it ignores the
    // dates we ask for), so `index` is NOT the whole book. Pruning everything outside
    // it deleted a full prior year of history once — never again. We derive the
    // covered window from the dates Tally returned and prune strictly inside it, so
    // history outside the loaded period is untouched.
    if (index.length > 0 && coveredDates.length > 0) {
      const dates = coveredDates;
      const deleted = await pruneVouchers(
        cfg,
        company.guid,
        index.map((x) => x.guid).filter(Boolean),
        dates[0],
        dates[dates.length - 1]
      );
      if (deleted > 0)
        logger.info(
          { company: company.name, deleted, window: `${dates[0]}..${dates[dates.length - 1]}` },
          "Pruned vouchers deleted in Tally (within fetched window)"
        );
    }

    // Set the watermark once, after the whole book is in, so a mid-backfill crash
    // re-runs from scratch (safe — ingest upserts by GUID) rather than skipping.
    if (alterIds.length > 0) {
      cstate.voucherAlterId = Math.max(0, ...alterIds);
    }
  } else {
    // Delta sync: fetch all time, but filtered natively by Tally using AlterId
    const allVouchers = await source.listVouchers(
      company.name,
      "",
      "",
      cstate.voucherAlterId
    );
    
    // Safety check against reset watermarks or Tally anomalies
    if (allVouchers.length > 0 && maxAlterIdOf(allVouchers) < cstate.voucherAlterId) {
      logger.warn(
        { company: company.name, watermark: cstate.voucherAlterId, maxSeen: maxAlterIdOf(allVouchers) },
        "Voucher watermark is ahead of all records; resetting for a full reload"
      );
      cstate.voucherAlterId = 0;
    }
    
    const newVouchers = cstate.voucherAlterId === 0
      ? allVouchers
      : allVouchers.filter((v) => v.alterId > cstate.voucherAlterId);
      
    if (newVouchers.length > 0) {
      const maxAlterId = Math.max(0, ...newVouchers.map((v) => v.alterId));
      const res = await pushBatch(cfg, {
        companyGuid: company.guid,
        companyName: company.name,
        entityType: "voucher",
        records: newVouchers,
        maxAlterId,
      });
      cstate.voucherAlterId = Math.max(cstate.voucherAlterId, maxAlterId);
      logger.info({ company: company.name, pushed: newVouchers.length, ...res }, "Synced vouchers (delta)");
      totalNewVouchers += newVouchers.length;
    }
  }

  await onPhase?.("transactions", {
    ledgers: newLedgers.length,
    vouchers: totalNewVouchers,
  });

  return {
    groups: newGroups.length,
    ledgers: newLedgers.length,
    vouchers: totalNewVouchers,
  };
}

/**
 * Run one full sync cycle across every company loaded in Tally (each with its
 * own watermark). An explicit COMPANY_GUID override restricts to that one.
 */
export async function runSyncCycle(source: TallySource, cfg: Config) {
  const companies = await source.listCompanies();
  if (companies.length === 0) {
    throw new Error("No company is loaded in Tally. Open one and retry.");
  }

  // Report every loaded company (dashboard shows them) and learn about resyncs and
  // diagnostic requests.
  const { resyncRequestedAt, diagnosticRequestedAt } = await reportCompanies(
    cfg,
    companies
  );

  // Which companies to sync: an explicit override picks one, else all loaded.
  let targets = companies;
  if (cfg.companyGuid) {
    const match = companies.find((c) => c.guid === cfg.companyGuid);
    if (match) targets = [match];
    else
      logger.warn(
        { configuredGuid: cfg.companyGuid, loaded: companies.map((c) => c.name) },
        "Configured company not loaded; syncing all loaded companies instead."
      );
  }

  const state = await loadState();

  // A dashboard resync is device-level: zero every company's watermark once.
  // `isResync` marks THIS cycle as the one doing the full reload, so progress is
  // reported only now — not on later cycles (once acked, the ack equals the request
  // forever, so we can't use that comparison for "is this a resync cycle").
  let isResync = false;
  if (resyncRequestedAt && resyncRequestedAt !== state.lastResyncAck) {
    logger.info(
      { resyncRequestedAt, previousAck: state.lastResyncAck },
      "Resync requested; forcing a full reload of all companies"
    );
    for (const cs of Object.values(state.companies)) {
      cs.groupAlterId = 0;
      cs.ledgerAlterId = 0;
      cs.voucherAlterId = 0;
    }
    state.lastResyncAck = resyncRequestedAt;
    isResync = true;
  }

  // A dashboard diagnostic request: probe Tally and upload the report so it can be
  // read in the browser. Runs once per request (acked like resync). Best-effort —
  // never let it break the sync loop.
  if (diagnosticRequestedAt && diagnosticRequestedAt !== state.lastDiagnosticAck) {
    logger.info({ diagnosticRequestedAt }, "Diagnostic requested; probing Tally");
    try {
      let report: string;
      if (!(source instanceof TallyClient)) {
        report = "Diagnostic unavailable: connector is running in mock mode.";
      } else {
        // Probe EVERY loaded company — the one with the problem isn't necessarily
        // the first, and comparing a healthy company against a broken one is what
        // localises the cause.
        const parts: string[] = [];
        for (const co of companies) {
          parts.push(await probeVoucherFetch(source, co.name, co.startingFrom));
          parts.push("-".repeat(60));
        }
        report = parts.join("\n");
      }
      await uploadDiagnostic(cfg, report);
      logger.info("Diagnostic report uploaded");
    } catch (err) {
      await uploadDiagnostic(
        cfg,
        `Diagnostic failed: ${(err as Error).message}`
      ).catch(() => null);
      logger.warn({ err: (err as Error).message }, "Diagnostic failed");
    }
    state.lastDiagnosticAck = diagnosticRequestedAt;
    await saveState(state);
  }

  // A resync just triggered this cycle (watermarks were zeroed above). Report live
  // progress so the dashboard can show a bar. `isResync` was set in the resync block.
  const totalCompanies = targets.length;
  const report = async (
    phase: "starting" | "accounts" | "transactions" | "done",
    companyIndex: number,
    company: string,
    counts: { ledgers: number; vouchers: number }
  ) => {
    if (!isResync) return;
    // Overall fraction: each company contributes an equal slice; accounts fills the
    // first half of its slice, transactions the second.
    const stageFrac = phase === "accounts" ? 0.5 : phase === "transactions" ? 1 : 0;
    const done = phase === "done" ? totalCompanies : companyIndex - 1 + stageFrac;
    await uploadResyncProgress(cfg, {
      phase,
      company,
      companyIndex,
      companyCount: totalCompanies,
      ledgers: counts.ledgers,
      vouchers: counts.vouchers,
      fraction: totalCompanies > 0 ? Math.min(1, done / totalCompanies) : 0,
      updatedAt: new Date().toISOString(),
    });
  };

  if (isResync) await report("starting", 0, "", { ledgers: 0, vouchers: 0 });

  let groups = 0;
  let ledgers = 0;
  let vouchers = 0;
  let index = 0;
  for (const company of targets) {
    index++;
    const cstate = companyState(state, company.guid);
    let cLedgers = 0;
    let cVouchers = 0;
    try {
      const r = await syncCompany(
        source,
        cfg,
        company,
        cstate,
        isResync
          ? async (phase, counts) => {
              cLedgers = counts.ledgers || cLedgers;
              cVouchers = counts.vouchers || cVouchers;
              await report(phase, index, company.name, {
                ledgers: cLedgers,
                vouchers: cVouchers,
              });
            }
          : undefined
      );
      groups += r.groups;
      ledgers += r.ledgers;
      vouchers += r.vouchers;
    } catch (err) {
      // Don't let one company's failure abort the others.
      logger.error(
        { company: company.name, err: (err as Error).message },
        "Sync failed for company; continuing with the rest"
      );
    }
  }

  await saveState(state);
  if (isResync)
    await report("done", totalCompanies, "", { ledgers, vouchers });
  return { companies: targets.length, groups, ledgers, vouchers };
}
