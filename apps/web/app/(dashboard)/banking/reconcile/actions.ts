"use server";

import { revalidatePath } from "next/cache";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { submitReconciliation as submitReconciliationRepo } from "@/lib/repo/banking";
import { writeAudit } from "@/lib/repo/audit";

export async function submitReconciliation(
  bankLedgerName: string,
  reconciliations: { statementId: string; voucherId: string; bankersDate: string }[]
) {
  const tenant = await getSessionTenant();
  if (!tenant) return { error: "Not authenticated" };
  if (!can(tenant.role, "post")) {
    return { error: "You don't have permission to reconcile." };
  }

  const company = await getActiveCompany(tenant.orgId);
  if (!company) return { error: "No active company" };

  try {
    const { matched } = await submitReconciliationRepo(
      tenant.orgId,
      tenant.userId,
      company.companyGuid,
      bankLedgerName,
      reconciliations
    );

    await writeAudit(
      tenant,
      "bank.reconcile",
      `${matched} transaction(s) reconciled on ${bankLedgerName}`
    );

    revalidatePath("/banking/reconcile");
    return { success: true, matched };
  } catch (error) {
    console.error("Reconciliation error:", error);
    return { error: (error as Error).message || "Failed to submit reconciliation" };
  }
}
