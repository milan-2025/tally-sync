"use server";

import { auth } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { Voucher, TallyCompany } from "@/lib/models";
import { BankStatementRow } from "@/lib/models/bank-statement";
import { alterVoucherCommand } from "@/lib/repo/commands";
import type { WriteVoucherPayload } from "@tally-sync/shared";
import { revalidatePath } from "next/cache";

export async function submitReconciliation(
  bankLedgerName: string,
  reconciliations: { statementId: string; voucherId: string; bankersDate: string }[]
) {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  await connectToDatabase();
  
  const company = await TallyCompany.findOne({ orgId: session.user.orgId, isActive: true }).lean();
  if (!company) return { error: "No active company" };

  try {
    for (const rec of reconciliations) {
      // 1. Mark statement row as reconciled
      await BankStatementRow.findByIdAndUpdate(rec.statementId, {
        status: "reconciled",
        matchedVoucherId: rec.voucherId
      });

      // 2. Fetch the voucher to build the alter command
      const voucher = await Voucher.findById(rec.voucherId).lean();
      if (!voucher) continue;

      // 3. Update the bankAllocations for the matching ledger line
      const updatedLines = voucher.entries.map((entry) => {
        if (entry.ledgerName === bankLedgerName) {
          // If no allocations, create a default one based on the voucher amount
          let allocs = entry.bankAllocations && entry.bankAllocations.length > 0 
            ? [...entry.bankAllocations] 
            : [{
                date: voucher.date.toISOString().slice(0,10),
                instrumentDate: voucher.date.toISOString().slice(0,10),
                instrumentNumber: "Reconciled",
                transactionType: "Cheque/DD",
                amount: entry.amount
              }];
          
          // Set bankersDate on all allocations for this line
          allocs = allocs.map(a => ({ ...a, bankersDate: rec.bankersDate }));
          return { ...entry, bankAllocations: allocs };
        }
        return entry;
      });

      // 4. Queue the voucher.alter command
      const payload: WriteVoucherPayload = {
        voucherKind: voucher.voucherType as any,
        tallyGuid: voucher.tallyGuid,
        voucherNumber: voucher.voucherNumber,
        date: voucher.date.toISOString().slice(0,10),
        narration: voucher.narration,
        lines: updatedLines.map(l => ({
          ledgerName: l.ledgerName,
          drCr: l.amount > 0 ? "dr" : "cr",
          amount: Math.abs(l.amount),
          bankAllocations: l.bankAllocations
        }))
      };

      await alterVoucherCommand(session.user.orgId, session.user.id, company.companyGuid, payload);
    }
    
    revalidatePath("/banking/reconcile");
    return { success: true };
  } catch (error: any) {
    console.error("Reconciliation error:", error);
    return { error: error.message || "Failed to submit reconciliation" };
  }
}
