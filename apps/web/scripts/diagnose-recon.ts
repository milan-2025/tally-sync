/**
 * READ-ONLY: inspect the reconciliation fingerprints for MILES SERVICES —
 * closingFrom (set only by the NEW ingest), optional-flag counts (set only by the
 * NEW connector), then run the NEW reconcileBalances locally to compare with what
 * the deployed site shows. Run: npx tsx scripts/diagnose-recon.ts
 */
import { config } from "dotenv";
import { resolve } from "path";

config({ path: resolve(process.cwd(), ".env.local") });

async function main() {
  const mongoose = (await import("mongoose")).default;
  const { reconcileBalances } = await import("../lib/repo/postings");

  await mongoose.connect(process.env.MONGODB_URI!);
  const db = mongoose.connection.db!;
  const co = await db
    .collection("tallyCompanies")
    .findOne({ companyName: /MILES SERVICES/i });
  if (!co) throw new Error("company not found");
  console.log("Company:", co.companyName);
  console.log("openingAsOf:", co.openingAsOf);
  console.log("closingFrom:", co.closingFrom ?? "(NOT SET — new ingest never ran)");

  const vouchers = db.collection("vouchers");
  const [total, optional, cancelled, withFlagField] = await Promise.all([
    vouchers.countDocuments({ companyGuid: co.companyGuid }),
    vouchers.countDocuments({ companyGuid: co.companyGuid, isOptional: true }),
    vouchers.countDocuments({ companyGuid: co.companyGuid, isCancelled: true }),
    vouchers.countDocuments({
      companyGuid: co.companyGuid,
      isOptional: { $exists: true },
    }),
  ]);
  console.log({ total, optional, cancelled, withFlagField });

  const earliest = await vouchers
    .find({ companyGuid: co.companyGuid })
    .sort({ date: 1 })
    .limit(1)
    .project({ date: 1 })
    .toArray();
  const latest = await vouchers
    .find({ companyGuid: co.companyGuid })
    .sort({ date: -1 })
    .limit(1)
    .project({ date: 1 })
    .toArray();
  console.log(
    "voucher range:",
    earliest[0]?.date?.toISOString().slice(0, 10),
    "→",
    latest[0]?.date?.toISOString().slice(0, 10)
  );

  console.log("\nRunning NEW reconcileBalances locally…");
  const r = await reconcileBalances(co.orgId.toString(), co.companyGuid);
  console.log("ok:", r.ok, "| mismatches:", r.mismatches.length, "| trialBalanceDelta:", r.trialBalanceDelta.toFixed(2));
  for (const m of r.mismatches.slice(0, 10)) {
    console.log(
      `  ${m.name.slice(0, 40).padEnd(42)} derived ${m.derived.toFixed(2).padStart(15)}  tally ${m.tallyClosing.toFixed(2).padStart(15)}  diff ${m.diff.toFixed(2)}`
    );
  }
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
