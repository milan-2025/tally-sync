import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { listCompanies } from "@/lib/repo/companies";
import { listLedgers, listRecentVouchers } from "@/lib/repo/reports";
import { VoucherForm } from "@/components/vouchers/voucher-form";

const VOUCHER_TYPES = [
  "Payment",
  "Receipt",
  "Contra",
  "Journal",
  "Debit Note",
  "Credit Note",
];

export const dynamic = "force-dynamic";

export default async function VouchersPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "post")) redirect("/dashboard");

  const companies = await listCompanies(tenant.orgId);
  const active = companies.find((c) => c.isActive) ?? companies[0] ?? null;
  const [ledgersRes, recent] = active
    ? await Promise.all([
        listLedgers(tenant.orgId, active.companyGuid),
        listRecentVouchers(tenant.orgId, active.companyGuid, VOUCHER_TYPES),
      ])
    : [{ data: [], total: 0 }, []];

  const ledgers = ledgersRes.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Vouchers</h1>
        <p className="text-sm text-muted-foreground">
          Create Payment, Receipt, Contra and Journal entries — they post
          directly to your books.
        </p>
      </div>
      <VoucherForm
        companyGuid={active?.companyGuid ?? null}
        companyName={active?.companyName ?? null}
        ledgerNames={ledgers.map((l) => l.name)}
        recentVouchers={recent}
      />
    </div>
  );
}
