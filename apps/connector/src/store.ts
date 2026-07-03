import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve } from "path";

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

const STORE_FILE = resolve(process.cwd(), ".connector-config.json");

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
