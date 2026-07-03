import crypto from "crypto";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { PairingCode, Device } from "@/lib/models";
import { hashToken } from "@/lib/tenant";

/**
 * Pairing links a generic connector install to an org. A dashboard user
 * generates a short-lived, one-time code; the connector redeems it for a device
 * token. Only the token's hash is ever stored.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

// Human-friendly, unambiguous charset (no 0/O/1/I).
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomCodeSegment(len: number): string {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  return out;
}

function makePairingCode(): string {
  return `TALLY-${randomCodeSegment(4)}-${randomCodeSegment(3)}`;
}

export interface GeneratedCode {
  code: string;
  expiresAt: Date;
}

/** Create a one-time pairing code for an org. */
export async function generatePairingCode(
  tenantId: string
): Promise<GeneratedCode> {
  await connectToDatabase();
  const ttlMinutes = Number(process.env.PAIRING_CODE_TTL_MINUTES || 15);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

  // Retry a couple of times in the astronomically unlikely event of collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makePairingCode();
    try {
      await PairingCode.create({ orgId: oid(tenantId), code, expiresAt });
      return { code, expiresAt };
    } catch (err) {
      if ((err as { code?: number }).code === 11000) continue;
      throw err;
    }
  }
  throw new Error("Could not generate a unique pairing code");
}

export interface RedeemResult {
  deviceToken: string;
  tenantId: string;
  deviceId: string;
}

/**
 * Redeem a code: validate it's unexpired + unredeemed, mint a device token,
 * store only its hash, mark the code used. Returns the raw token ONCE.
 */
export async function redeemPairingCode(
  code: string,
  label?: string
): Promise<RedeemResult | null> {
  await connectToDatabase();

  const pairing = await PairingCode.findOne({ code: code.trim().toUpperCase() });
  if (!pairing) return null;
  if (pairing.redeemedAt) return null;
  if (pairing.expiresAt.getTime() < Date.now()) return null;

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const device = await Device.create({
    orgId: pairing.orgId,
    deviceTokenHash: hashToken(rawToken),
    label: label || "Tally Connector",
    lastSeenAt: null,
    revokedAt: null,
  });

  // Mark redeemed atomically-ish (guard against a concurrent second redeem).
  const claimed = await PairingCode.findOneAndUpdate(
    { _id: pairing._id, redeemedAt: null },
    { $set: { redeemedAt: new Date(), redeemedDeviceId: device._id } }
  );
  if (!claimed) {
    // Lost the race — roll back the device we created.
    await Device.deleteOne({ _id: device._id });
    return null;
  }

  return {
    deviceToken: rawToken,
    tenantId: pairing.orgId.toString(),
    deviceId: device._id.toString(),
  };
}
