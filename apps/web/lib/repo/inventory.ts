import { Unit, StockItem, Voucher } from "../models";
import { connectToDatabase } from "../mongodb";
import mongoose from "mongoose";

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export async function createUnit(
  tenantId: string,
  companyGuid: string,
  payload: { name: string; formalName?: string }
) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  try {
    const created = await Unit.create({
      orgId,
      companyGuid,
      tallyGuid: `app-unit:${crypto.randomUUID()}`,
      name: payload.name.trim(),
      formalName: payload.formalName?.trim() || "",
    });
    return { ok: true, id: created._id.toString() };
  } catch (err: any) {
    if (err.code === 11000) return { ok: false, error: "Unit already exists." };
    return { ok: false, error: err.message };
  }
}

export async function createStockItem(
  tenantId: string,
  companyGuid: string,
  payload: {
    name: string;
    unit: string;
    openingBalance?: number;
    openingRate?: number;
    openingValue?: number;
    hsnCode?: string;
  }
) {
  await connectToDatabase();
  const orgId = oid(tenantId);
  try {
    const created = await StockItem.create({
      orgId,
      companyGuid,
      tallyGuid: `app-item:${crypto.randomUUID()}`,
      name: payload.name.trim(),
      unit: payload.unit.trim(),
      openingBalance: payload.openingBalance || 0,
      openingRate: payload.openingRate || 0,
      openingValue: payload.openingValue || 0,
      hsnCode: payload.hsnCode?.trim() || "",
    });
    return { ok: true, id: created._id.toString() };
  } catch (err: any) {
    if (err.code === 11000) return { ok: false, error: "Stock Item already exists." };
    return { ok: false, error: err.message };
  }
}

export async function listUnits(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  return Unit.find({ orgId: oid(tenantId), companyGuid }).sort({ name: 1 }).lean();
}

export async function listStockItems(tenantId: string, companyGuid: string) {
  await connectToDatabase();
  return StockItem.find({ orgId: oid(tenantId), companyGuid }).sort({ name: 1 }).lean();
}

/**
 * Calculate the total closing stock value using FIFO (First-In, First-Out).
 * For FIFO, we track chronological "inwards" (purchases + opening stock) and
 * consume them sequentially by "outwards" (sales).
 */
export async function calculateClosingStockFIFO(
  tenantId: string,
  companyGuid: string,
  asAtDate?: Date
) {
  await connectToDatabase();
  const orgId = oid(tenantId);

  // 1. Fetch all stock items for opening balances
  const items = await StockItem.find({ orgId, companyGuid }).lean();
  
  // 2. Fetch all inventory vouchers (Purchase and Sales)
  const dateFilter = asAtDate ? { $lte: asAtDate } : {};
  const vouchers = await Voucher.find({
    orgId,
    companyGuid,
    date: dateFilter,
    "items.0": { $exists: true },
    voucherType: { $in: ["Purchase", "Sales"] },
  })
    .sort({ date: 1 }) // Chronological order is critical for FIFO
    .select("voucherType date items")
    .lean();

  // Track stock per item: map of stockItemName -> array of { qty, rate, value } (the FIFO queue)
  const stockMap = new Map<string, { qty: number; rate: number; value: number }[]>();

  for (const item of items) {
    if (item.openingBalance > 0) {
      stockMap.set(item.name, [
        {
          qty: item.openingBalance,
          rate: item.openingRate || (item.openingValue / item.openingBalance),
          value: item.openingValue,
        },
      ]);
    } else {
      stockMap.set(item.name, []);
    }
  }

  // 3. Process vouchers chronologically
  for (const v of vouchers) {
    for (const line of v.items || []) {
      const { stockItem, quantity, rate, amount } = line;
      if (!stockItem || quantity <= 0) continue;

      let queue = stockMap.get(stockItem) || [];

      if (v.voucherType === "Purchase") {
        // Inward: add to the back of the queue
        queue.push({ qty: quantity, rate, value: amount });
      } else if (v.voucherType === "Sales") {
        // Outward: consume from the front of the queue
        let qtyToConsume = quantity;
        
        while (qtyToConsume > 0 && queue.length > 0) {
          const batch = queue[0];
          if (batch.qty <= qtyToConsume) {
            // Consume entire batch
            qtyToConsume -= batch.qty;
            queue.shift(); // Remove empty batch
          } else {
            // Consume partial batch
            batch.qty -= qtyToConsume;
            batch.value = batch.qty * batch.rate; // Re-evaluate remaining value
            qtyToConsume = 0;
          }
        }
      }
      
      stockMap.set(stockItem, queue);
    }
  }

  // 4. Sum up the remaining value across all items
  let totalClosingStockValue = 0;
  for (const queue of Array.from(stockMap.values())) {
    for (const batch of queue) {
      totalClosingStockValue += batch.value;
    }
  }

  return totalClosingStockValue;
}
