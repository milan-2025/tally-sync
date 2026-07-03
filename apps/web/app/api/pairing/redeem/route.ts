import { NextResponse } from "next/server";
import { z } from "zod";
import type { RedeemResponse } from "@tally-sync/shared";
import { redeemPairingCode } from "@/lib/repo/pairing";
import { rateLimit, clientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";

const schema = z.object({
  code: z.string().min(4).max(64),
  label: z.string().max(80).optional(),
});

/**
 * Connector redeems a pairing code for a device token. Unauthenticated but
 * rate-limited to blunt brute-forcing the code space.
 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  const rl = await rateLimit(`redeem:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many attempts. Try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid code" }, { status: 400 });
  }

  const result = await redeemPairingCode(parsed.data.code, parsed.data.label);
  if (!result) {
    return NextResponse.json(
      { error: "Code is invalid, expired, or already used." },
      { status: 400 }
    );
  }

  const res: RedeemResponse = {
    deviceToken: result.deviceToken,
    tenantId: result.tenantId,
  };
  return NextResponse.json(res);
}
