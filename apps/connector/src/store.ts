import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve, join } from "path";

/**
 * Local persistent credential store for the connector. After pairing, the
 * device token + tenant id are written here so the connector doesn't need to
 * re-pair on every start. This file is machine-local and must never be committed.
 */
export interface ConnectorStore {
  apiBaseUrl?: string;
  deviceToken?: string;
  tenantId?: string;
  companyGuid?: string;
  companyName?: string;
}

/**
 * Where config lives. In the packaged binary this MUST be a fixed, absolute path
 * — the installer runs setup from one folder while the Windows background task
 * runs from another (often System32), so relative-to-cwd would split them into
 * two different files. We use %ProgramData%\TallySync. In dev we use the cwd.
 */
export function getConfigDir(): string {
  if (process.env.TALLYSYNC_DIR) return process.env.TALLYSYNC_DIR;
  const packaged = process.env.CONNECTOR_PACKAGED === "1"; // baked into the exe
  if (packaged && process.platform === "win32" && process.env.PROGRAMDATA) {
    return join(process.env.PROGRAMDATA, "TallySync");
  }
  return process.cwd();
}

const CONFIG_DIR = getConfigDir();
try {
  mkdirSync(CONFIG_DIR, { recursive: true });
} catch {
  /* best effort */
}

const STORE_FILE = resolve(CONFIG_DIR, ".connector-config.json");

export function loadStore(): ConnectorStore {
  try {
    if (!existsSync(STORE_FILE)) return {};
    return JSON.parse(readFileSync(STORE_FILE, "utf8")) as ConnectorStore;
  } catch {
    return {};
  }
}

export function saveStore(patch: Partial<ConnectorStore>): ConnectorStore {
  const next = { ...loadStore(), ...patch };
  writeFileSync(STORE_FILE, JSON.stringify(next, null, 2), "utf8");
  return next;
}

/** Clear the device token (e.g. after a 401) so the next run re-pairs. */
export function clearToken(): void {
  const s = loadStore();
  delete s.deviceToken;
  delete s.tenantId;
  writeFileSync(STORE_FILE, JSON.stringify(s, null, 2), "utf8");
}
