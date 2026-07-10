"use server";

import { revalidatePath } from "next/cache";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { insertBankStatementRows } from "@/lib/repo/banking";
import { writeAudit } from "@/lib/repo/audit";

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
  const tenant = await getSessionTenant();
  if (!tenant) return { error: "Not authenticated" };
  if (!can(tenant.role, "post")) {
    return { error: "You don't have permission to import statements." };
  }

  const company = await getActiveCompany(tenant.orgId);
  if (!company) return { error: "No active company" };

  try {
    const count = await insertBankStatementRows(
      tenant.orgId,
      company.companyGuid,
      bankLedgerName,
      rows
    );

    await writeAudit(
      tenant,
      "bank.import",
      `${count} statement row(s) imported for ${bankLedgerName}`
    );

    revalidatePath("/banking");
    return { success: true, count };
  } catch (error) {
    console.error("Import error:", error);
    return { error: (error as Error).message || "Failed to import statement" };
  }
}
