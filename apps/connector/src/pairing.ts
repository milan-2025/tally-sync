import axios, { AxiosError } from "axios";
import type { RedeemRequest, RedeemResponse } from "@tally-sync/shared";
import { logger } from "./logger.js";
import { saveStore } from "./store.js";

/**
 * Redeems a pairing code for a device token and persists it locally. The raw
 * token is returned by the server exactly once — we store it immediately.
 */
export async function pairWithCode(
  apiBaseUrl: string,
  code: string,
  label?: string
): Promise<{ deviceToken: string; tenantId: string }> {
  const url = `${apiBaseUrl.replace(/\/$/, "")}/api/pairing/redeem`;
  const body: RedeemRequest = { code: code.trim(), label };

  try {
    const res = await axios.post<RedeemResponse>(url, body, {
      headers: { "Content-Type": "application/json" },
      timeout: 30_000,
    });
    const { deviceToken, tenantId } = res.data;
    saveStore({ deviceToken, tenantId });
    logger.info({ tenantId }, "Paired successfully; device token stored");
    return { deviceToken, tenantId };
  } catch (err) {
    const e = err as AxiosError<{ error?: string }>;
    const msg =
      e.response?.data?.error ||
      (e.response?.status === 429
        ? "Too many attempts; wait and try again."
        : e.message);
    throw new Error(`Pairing failed: ${msg}`);
  }
}
