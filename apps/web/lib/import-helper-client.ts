/**
 * Browser-side client for the local "Tally Import Helper" (a small .exe the user
 * runs on their Tally PC). The helper listens on loopback and bridges the
 * browser to TallyPrime; this app never talks to Tally directly.
 *
 * Chrome/Edge treat http://127.0.0.1 as a secure context, so an https app page
 * may call it; the helper's CORS allow-list restricts who can read the response.
 */

export const HELPER_BASE_URL = "http://127.0.0.1:9099";

/**
 * Where users download the helper. Points at our own route (not GitHub directly)
 * which resolves the newest `helper-v*` release asset — deterministic and fully
 * independent of the connector version's `releases/latest` download.
 */
export const HELPER_DOWNLOAD_URL = "/api/download/helper";

export interface HelperStatus {
  reachable: boolean;
  tallyCompany: string | null;
  /** Present when several companies are loaded and the active one is ambiguous. */
  loadedCompanies?: string[];
  error?: string;
}

export interface HelperPull {
  ok: boolean;
  tallyCompany?: string;
  xmls?: string[];
  /** Remote (Tally.NET) company: masters only, no transaction history. */
  remote?: boolean;
  reachable?: boolean;
  error?: string;
}

/** Thrown when the helper isn't running / can't be reached at all. */
export class HelperUnavailableError extends Error {}

async function call<T>(path: string, timeoutMs = 60_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${HELPER_BASE_URL}${path}`, { signal: ctrl.signal });
    return (await res.json()) as T;
  } catch {
    // Network error / abort / connection refused → the helper isn't running.
    throw new HelperUnavailableError(
      "Can't reach the Import Helper. Make sure you've downloaded and run it on " +
        "the computer where Tally is open, then try again."
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Quick reachability + active-company check (short timeout). */
export function getHelperStatus(): Promise<HelperStatus> {
  return call<HelperStatus>("/status", 8_000);
}

/** Pull the active company's masters + day book (can take a while on big books). */
export function pullFromHelper(): Promise<HelperPull> {
  return call<HelperPull>("/pull", 120_000);
}
