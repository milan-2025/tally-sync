/**
 * Tenant-isolation test (Phase 2 acceptance): proves one org can never read
 * another org's data, that pairing yields org-scoped tokens, and that revocation
 * works. Creates two throwaway orgs, exercises the repo + pairing layer, asserts,
 * then cleans everything up.
 *
 * Run:  npm run test:isolation -w apps/web
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });

import mongoose from "mongoose";
import { connectToDatabase } from "../lib/mongodb";
import {
  Organization,
  User,
  Device,
  Ledger,
  Voucher,
  PairingCode,
  TallyCompany,
  SyncState,
} from "../lib/models";
import { createOrgWithOwner } from "../lib/repo/accounts";
import { generatePairingCode, redeemPairingCode } from "../lib/repo/pairing";
import { upsertLedgers } from "../lib/repo/ingest";
import { listLedgers } from "../lib/repo/reports";
import { getDeviceTenant } from "../lib/tenant";
import { revokeDevice } from "../lib/repo/devices";

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (cond) {
    console.log(`  ✓ ${msg}`);
  } else {
    console.error(`  ✗ FAIL: ${msg}`);
    failures++;
  }
}

const suffix = Date.now();
const emailA = `iso-a-${suffix}@test.local`;
const emailB = `iso-b-${suffix}@test.local`;

async function main() {
  await connectToDatabase();

  // --- Set up two orgs ---
  const a = await createOrgWithOwner({
    orgName: `IsoTest A ${suffix}`,
    email: emailA,
    password: "password123",
  });
  const b = await createOrgWithOwner({
    orgName: `IsoTest B ${suffix}`,
    email: emailB,
    password: "password123",
  });
  if (!a.ok || !b.ok) throw new Error("setup failed to create orgs");
  console.log("Set up two orgs:", a.orgId, b.orgId);

  // --- Pairing yields an org-scoped device token ---
  console.log("\nPairing:");
  const { code } = await generatePairingCode(a.orgId);
  const redeemed = await redeemPairingCode(code);
  assert(!!redeemed, "pairing code redeems to a device token");
  assert(redeemed?.tenantId === a.orgId, "redeemed token maps to org A");

  const resolved = await getDeviceTenant(`Bearer ${redeemed!.deviceToken}`);
  assert(resolved?.orgId === a.orgId, "token resolves server-side to org A");

  console.log("\nRedeem safety:");
  const second = await redeemPairingCode(code);
  assert(second === null, "a used pairing code cannot be redeemed twice");

  // --- Data written for A is invisible to B ---
  console.log("\nData isolation:");
  await upsertLedgers(a.orgId, "company-A", [
    {
      tallyGuid: "led-secret-a",
      name: "Org A Secret Ledger",
      parent: "Sundry Debtors",
      closingBalance: 999,
      openingBalance: 0,
      alterId: 1,
    },
  ]);

  const aLedgers = (await listLedgers(a.orgId, "company-A")).data;
  const bLedgers = (await listLedgers(b.orgId, "company-A")).data;
  assert(
    aLedgers.some((l) => l.tallyGuid === "led-secret-a"),
    "org A can read its own ledger"
  );
  assert(
    bLedgers.length === 0,
    "org B reads ZERO of org A's ledgers (isolation holds)"
  );

  // --- Revocation ---
  console.log("\nRevocation:");
  const ok = await revokeDevice(a.orgId, redeemed!.deviceId);
  assert(ok, "device can be revoked by its own org");
  const afterRevoke = await getDeviceTenant(`Bearer ${redeemed!.deviceToken}`);
  assert(afterRevoke === null, "revoked token no longer authenticates");

  // Cross-org revoke must not work.
  const { code: codeB } = await generatePairingCode(b.orgId);
  const redeemedB = await redeemPairingCode(codeB);
  const crossRevoke = await revokeDevice(a.orgId, redeemedB!.deviceId);
  assert(!crossRevoke, "org A cannot revoke org B's device");

  // --- Cleanup ---
  await cleanup(a.orgId, b.orgId);

  console.log(
    failures === 0
      ? "\n✅ ALL ISOLATION CHECKS PASSED"
      : `\n❌ ${failures} CHECK(S) FAILED`
  );
  await mongoose.disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

async function cleanup(orgA: string, orgB: string) {
  const ids = [orgA, orgB].map((s) => new mongoose.Types.ObjectId(s));
  await Promise.all([
    Organization.deleteMany({ _id: { $in: ids } }),
    User.deleteMany({ orgId: { $in: ids } }),
    Device.deleteMany({ orgId: { $in: ids } }),
    Ledger.deleteMany({ orgId: { $in: ids } }),
    Voucher.deleteMany({ orgId: { $in: ids } }),
    PairingCode.deleteMany({ orgId: { $in: ids } }),
    TallyCompany.deleteMany({ orgId: { $in: ids } }),
    SyncState.deleteMany({ orgId: { $in: ids } }),
  ]);
  console.log("\nCleaned up test orgs.");
}

main().catch(async (err) => {
  console.error(err);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
