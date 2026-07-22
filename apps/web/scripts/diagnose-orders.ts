/**
 * READ-ONLY diagnostic: why aren't sales orders matching their bills?
 * Prints voucher-type distribution, sample orders vs bills, and match attempts.
 * Run: npx tsx scripts/diagnose-orders.ts   (from apps/web)
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import mongoose from "mongoose";

// Minimal .env.local loader (tsx doesn't auto-load env files).
for (const line of readFileSync(resolve(__dirname, "../.env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI!);
  const db = mongoose.connection.db!;
  const vouchers = db.collection("vouchers");
  const companies = await db.collection("tallyCompanies").find({}).toArray();
  console.log("Companies:", companies.map((c) => `${c.companyName} (${c.companyGuid})`));

  for (const c of companies) {
    const companyGuid = c.companyGuid;
    console.log(`\n========== ${c.companyName} ==========`);

    // 1. All voucher types containing "order"
    const orderTypes = await vouchers
      .aggregate([
        { $match: { companyGuid, voucherType: { $regex: "order", $options: "i" } } },
        { $group: { _id: "$voucherType", n: { $sum: 1 } } },
      ])
      .toArray();
    console.log("Voucher types containing 'order':", orderTypes);

    // 2. Sales orders per my filter
    const orders = await vouchers
      .find({ companyGuid, voucherType: { $regex: "sales\\s*order", $options: "i" } })
      .project({ date: 1, voucherNumber: 1, partyName: 1, amount: 1 })
      .sort({ date: -1 })
      .limit(8)
      .toArray();
    console.log(`Sample sales orders (${orders.length} shown):`);
    for (const o of orders)
      console.log(
        `  ${o.date?.toISOString().slice(0, 10)}  #${o.voucherNumber}  ${o.partyName}  ₹${o.amount}`
      );

    // 3. Sales bill types + orderRefs presence
    const billTypes = await vouchers
      .aggregate([
        {
          $match: {
            companyGuid,
            voucherType: { $regex: "(^|[^a-zA-Z])sales?([^a-zA-Z]|$)", $options: "i" },
          },
        },
        {
          $group: {
            _id: "$voucherType",
            n: { $sum: 1 },
            withRefs: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ["$orderRefs", []] } }, 0] }, 1, 0] } },
          },
        },
      ])
      .toArray();
    console.log("Sales-ish voucher types (n, withOrderRefs):", billTypes);

    // 4. Recent bills for the parties of the latest orders + amount comparison
    for (const o of orders.slice(0, 5)) {
      const bills = await vouchers
        .find({
          companyGuid,
          partyName: o.partyName,
          voucherType: { $not: /order/i, $regex: "sales?", $options: "i" } as never,
        })
        .project({ date: 1, voucherNumber: 1, voucherType: 1, amount: 1, orderRefs: 1 })
        .sort({ date: -1 })
        .limit(3)
        .toArray();
      console.log(`  Order #${o.voucherNumber} (${o.partyName}, ₹${o.amount}) → candidate bills:`);
      for (const b of bills)
        console.log(
          `      ${b.date?.toISOString().slice(0, 10)} [${b.voucherType}] #${b.voucherNumber} ₹${b.amount} refs=${JSON.stringify(b.orderRefs ?? [])}`
        );
      if (bills.length === 0) console.log("      (none found for this party)");
    }
  }
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
