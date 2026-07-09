import { redirect } from "next/navigation";
import type { WriteVoucherPayload } from "@tally-sync/shared";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { listRecentCommands } from "@/lib/repo/commands";
import { listLedgers } from "@/lib/repo/reports";
import { ExpenseForm } from "@/components/expenses/expense-form";

export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "post")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);
  const [ledgersRes, recent] = active
    ? await Promise.all([
        listLedgers(tenant.orgId, active.companyGuid),
        listRecentCommands(tenant.orgId, active.companyGuid, "voucher.create"),
      ])
    : [{ data: [], total: 0 }, []];

  const ledgers = ledgersRes.data;

  // Expenses are Payment vouchers.
  const recentPayments = recent.filter(
    (c) => (c.payload as WriteVoucherPayload).voucherKind === "Payment"
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Expenses</h1>
        <p className="text-sm text-muted-foreground">
          Record office, utility, travel and other expenses — posted to Tally as
          payments through the connector.
        </p>
      </div>
      <ExpenseForm
        companyGuid={active?.companyGuid ?? null}
        companyName={active?.companyName ?? null}
        ledgerNames={ledgers.map((l) => l.name)}
        recentCommands={recentPayments}
      />
    </div>
  );
}
