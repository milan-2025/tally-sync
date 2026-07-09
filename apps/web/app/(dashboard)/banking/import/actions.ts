"use server";

import { auth } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { TallyCompany } from "@/lib/models";
import { BankStatementRow } from "@/lib/models/bank-statement";
import { revalidatePath } from "next/cache";

export type ImportRow = {
  date: string;
  description: string;
  refNumber: string;
  withdrawal: number;
  deposit: number;
  balance: number;
};

export async function importBankStatement(
  bankLedgerName: string,
  rows: ImportRow[]
) {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  await connectToDatabase();
  
  const company = await TallyCompany.findOne({ orgId: session.user.orgId, isActive: true }).lean();
  if (!company) return { error: "No active company" };

  try {
    const docs = rows.map(r => ({
      orgId: session.user.orgId,
      companyGuid: company.companyGuid,
      bankLedgerName,
      date: new Date(r.date),
      description: r.description,
      refNumber: r.refNumber,
      withdrawal: r.withdrawal,
      deposit: r.deposit,
      balance: r.balance,
      status: "unreconciled" as const,
    }));

    // Use insertMany to bulk insert
    await BankStatementRow.insertMany(docs);
    
    revalidatePath("/banking");
    return { success: true, count: docs.length };
  } catch (error: any) {
    console.error("Import error:", error);
    return { error: error.message || "Failed to import statement" };
  }
}
