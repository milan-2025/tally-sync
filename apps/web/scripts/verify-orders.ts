/**
 * READ-ONLY check: run the real salesOrderReport against the live DB and print
 * each order's status + linked bills. Run: npx tsx scripts/verify-orders.ts
 */
import { config } from "dotenv";
import { resolve } from "path";

config({ path: resolve(process.cwd(), ".env.local") });

async function main() {
  const mongoose = (await import("mongoose")).default;
  const { salesOrderReport } = await import("../lib/repo/orders");

  await mongoose.connect(process.env.MONGODB_URI!);
  const companies = await mongoose.connection
    .db!.collection("tallyCompanies")
    .find({ companyName: /MILES SERVICES/i })
    .toArray();

  for (const c of companies) {
    console.log(`\n===== ${c.companyName} =====`);
    const r = await salesOrderReport(c.orgId.toString(), c.companyGuid);
    console.log("Totals:", r.totals);
    for (const o of r.orders) {
      console.log(
        `#${o.voucherNumber.padEnd(4)} ${o.date.slice(0, 10)} ${o.partyName.slice(0, 38).padEnd(40)} ₹${String(o.amount).padStart(9)} → ${o.status.toUpperCase()} ${
          o.bills.length
            ? `(${o.bills.map((b) => `${b.voucherNumber}:${b.amount}:${b.matchedBy}`).join(", ")})`
            : ""
        }`
      );
    }
    console.log("\nParties pending:", r.parties.filter((p) => !p.allBilled).length);
  }
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
