import { redirect } from "next/navigation";
import Link from "next/link";
import { Upload, ArrowRight, Building2, Layers } from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { listBankLedgers } from "@/lib/repo/banking";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export const metadata = {
  title: "Banking & Reconciliation",
};

export default async function BankingHubPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  // Find active company
  const company = await getActiveCompany(tenant.orgId);
  if (!company) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center gap-4 text-center">
        <Layers className="size-10 text-muted-foreground" />
        <div className="max-w-sm space-y-2">
          <h2 className="text-xl font-semibold">No active company</h2>
          <p className="text-sm text-muted-foreground">
            Connect your Tally connector and select an active company to use the banking module.
          </p>
        </div>
      </div>
    );
  }

  // Find bank ledgers (simplification: parent includes 'Bank')
  const bankLedgers = await listBankLedgers(tenant.orgId, company.companyGuid);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Banking Hub</h1>
          <p className="text-muted-foreground">Manage your bank accounts and reconcile statements.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline">
            <Link href="/banking/import">
              <Upload className="mr-2 size-4" /> Import Statement
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {bankLedgers.length === 0 ? (
          <div className="col-span-full rounded-lg border border-dashed p-8 text-center">
            <Building2 className="mx-auto size-8 text-muted-foreground mb-3" />
            <h3 className="text-lg font-medium">No Bank Ledgers Found</h3>
            <p className="text-sm text-muted-foreground mt-1">
              We couldn't find any ledgers categorized under Bank Accounts in your Tally data.
            </p>
          </div>
        ) : (
          bankLedgers.map((ledger) => (
            <Card key={ledger.name}>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg">{ledger.name}</CardTitle>
                <CardDescription>{ledger.parent}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  ₹{Math.abs(ledger.closingBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  <span className="text-sm font-normal text-muted-foreground ml-1">
                    {ledger.closingBalance < 0 ? "Dr" : "Cr"}
                  </span>
                </div>
              </CardContent>
              <CardFooter>
                <Button asChild variant="secondary" className="w-full">
                  <Link href={`/banking/reconcile?ledger=${encodeURIComponent(ledger.name)}`}>
                    Reconcile <ArrowRight className="ml-2 size-4" />
                  </Link>
                </Button>
              </CardFooter>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
