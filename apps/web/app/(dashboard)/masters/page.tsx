import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { listRecentCommands } from "@/lib/repo/commands";
import { listGroupInfo } from "@/lib/repo/groups";
import { MasterForm } from "@/components/masters/master-form";

export const dynamic = "force-dynamic";

// Tally's default (primary) groups always exist; merged with the company's own
// groups so the picker only ever offers a group that Tally will accept.
const STANDARD_GROUPS = [
  "Bank Accounts", "Bank OD A/c", "Branch / Divisions", "Capital Account",
  "Cash-in-Hand", "Current Assets", "Current Liabilities", "Deposits (Asset)",
  "Direct Expenses", "Direct Incomes", "Duties & Taxes", "Fixed Assets",
  "Indirect Expenses", "Indirect Incomes", "Investments",
  "Loans & Advances (Asset)", "Loans (Liability)", "Misc. Expenses (ASSET)",
  "Provisions", "Purchase Accounts", "Reserves & Surplus", "Sales Accounts",
  "Secured Loans", "Stock-in-Hand", "Sundry Creditors", "Sundry Debtors",
  "Suspense A/c", "Unsecured Loans",
];

export default async function MastersPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "post")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);
  const [recent, groupInfo] = active
    ? await Promise.all([
        listRecentCommands(tenant.orgId, active.companyGuid, "ledger.create"),
        listGroupInfo(tenant.orgId, active.companyGuid),
      ])
    : [[], { names: [], nominal: [] }];
  const groups = Array.from(
    new Set([...STANDARD_GROUPS, ...groupInfo.names])
  ).sort();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Masters</h1>
        <p className="text-sm text-muted-foreground">
          Create customers, suppliers, banks, expense heads and ledgers — they’re
          created in Tally through the connector.
        </p>
      </div>
      <MasterForm
        companyGuid={active?.companyGuid ?? null}
        companyName={active?.companyName ?? null}
        groupOptions={groups}
        nominalGroups={groupInfo.nominal}
        recentCommands={recent}
      />
    </div>
  );
}
