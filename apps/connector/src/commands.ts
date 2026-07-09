import { readFile, writeFile } from "fs/promises";
import { resolve } from "path";
import axios, { AxiosError } from "axios";
import type {
  CommandAckItem,
  CommandsAckRequest,
  PendingCommandsResponse,
  WriteCommandDTO,
} from "@tally-sync/shared";
import type { Config } from "./config.js";
import { logger } from "./logger.js";
import { ReauthRequiredError } from "./push.js";
import { TallyUnreachableError } from "./tally.js";
import type { TallySource } from "./sync.js";
import { getConfigDir } from "./store.js";

/**
 * Outbound write path: pull queued commands from the cloud, apply them into the
 * local Tally, and report the outcome back. Tally stays the source of truth; a
 * successful create flows back on the next read-sync.
 *
 * Idempotency: we keep the set of command IDs already applied to Tally in a
 * local file, so a crash between "applied" and "ack" can't double-post — on the
 * next cycle we simply re-ack instead of re-applying.
 */

const APPLIED_FILE = resolve(getConfigDir(), ".commands-applied.json");
const MAX_REMEMBERED = 1000;

async function loadApplied(): Promise<Set<string>> {
  try {
    const raw = await readFile(APPLIED_FILE, "utf8");
    const arr = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(arr) ? (arr as string[]) : []);
  } catch {
    return new Set();
  }
}

async function saveApplied(ids: Set<string>): Promise<void> {
  // Bound the file: keep only the most recent IDs.
  const arr = [...ids].slice(-MAX_REMEMBERED);
  await writeFile(APPLIED_FILE, JSON.stringify(arr), "utf8");
}

async function fetchPending(cfg: Config): Promise<WriteCommandDTO[]> {
  const url = `${cfg.apiBaseUrl.replace(/\/$/, "")}/api/commands`;
  try {
    const res = await axios.get<PendingCommandsResponse>(url, {
      headers: { Authorization: `Bearer ${cfg.deviceToken}` },
      timeout: 30_000,
    });
    return res.data.commands ?? [];
  } catch (err) {
    const e = err as AxiosError;
    if (e.response?.status === 401) {
      throw new ReauthRequiredError("Device token rejected (401) fetching commands.");
    }
    logger.warn({ err: e.message }, "Could not fetch write commands (continuing)");
    return [];
  }
}

async function ack(cfg: Config, acks: CommandAckItem[]): Promise<void> {
  if (acks.length === 0) return;
  const url = `${cfg.apiBaseUrl.replace(/\/$/, "")}/api/commands/ack`;
  const body: CommandsAckRequest = { acks };
  try {
    await axios.post(url, body, {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.deviceToken}`,
      },
      timeout: 30_000,
    });
  } catch (err) {
    const e = err as AxiosError;
    if (e.response?.status === 401) {
      throw new ReauthRequiredError("Device token rejected (401) acking commands.");
    }
    // Leave un-acked; server keeps them pending and the local applied-set stops
    // a duplicate on the retry.
    logger.warn({ err: e.message }, "Could not ack write commands (will retry)");
  }
}

/** Apply one command to Tally. Returns an ack, or null to leave it pending. */
async function applyOne(
  source: TallySource,
  command: WriteCommandDTO,
  applied: Set<string>
): Promise<CommandAckItem | null> {
  const { commandId } = command;
  // Already applied but not yet acked (e.g. a prior crash) → just re-ack.
  if (applied.has(commandId)) {
    return { commandId, status: "applied" };
  }

  try {
    let result: Awaited<ReturnType<TallySource["importVoucher"]>>;
    if (command.kind === "voucher.create") {
      result = await source.importVoucher(command.companyName, command.payload, "Create");
    } else if (command.kind === "voucher.alter") {
      result = await source.importVoucher(command.companyName, command.payload, "Alter");
    } else if (command.kind === "ledger.create") {
      result = await source.importLedger(command.companyName, command.payload);
    } else {
      return {
        commandId,
        status: "failed",
        error: `Unsupported command kind: ${(command as { kind: string }).kind}`,
      };
    }
    if (result.ok) {
      applied.add(command.commandId);
      return {
        commandId: command.commandId,
        status: "applied",
        tally: {
          created: result.created,
          altered: result.altered,
          lastVchId: result.lastVchId,
        },
      };
    }
    // A real Tally rejection (unbalanced, missing ledger, …) won't fix itself.
    return { commandId: command.commandId, status: "failed", error: result.error };
  } catch (err) {
    if (err instanceof TallyUnreachableError) throw err; // leave pending, retry
    // Unexpected error applying — surface it as a failure so the user sees it.
    return {
      commandId: command.commandId,
      status: "failed",
      error: (err as Error).message,
    };
  }
}

/** Apply all pending write commands for this connector, then ack the results. */
export async function processCommands(
  source: TallySource,
  cfg: Config
): Promise<void> {
  const commands = await fetchPending(cfg);
  if (commands.length === 0) return;

  logger.info({ count: commands.length }, "Applying queued write commands");
  const applied = await loadApplied();
  const acks: CommandAckItem[] = [];

  for (const command of commands) {
    try {
      const item = await applyOne(source, command, applied);
      if (item) acks.push(item);
    } catch (err) {
      // Tally unreachable — stop here and leave the rest pending for next cycle.
      logger.warn(
        { err: (err as Error).message },
        "Tally unreachable while applying commands; leaving the rest pending"
      );
      break;
    }
  }

  await saveApplied(applied);
  await ack(cfg, acks);
  logger.info(
    {
      applied: acks.filter((a) => a.status === "applied").length,
      failed: acks.filter((a) => a.status === "failed").length,
    },
    "Write commands processed"
  );
}
