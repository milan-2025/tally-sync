import { redirect } from "next/navigation";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DownloadCloud, ShieldAlert, Database, UploadCloud } from "lucide-react";
import Link from "next/link";
import { RestoreToTally } from "@/components/backup/restore-to-tally";

export const dynamic = "force-dynamic";

export default async function BackupPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  
  if (!can(tenant.role, "manage")) redirect("/dashboard");

  const active = await getActiveCompany(tenant.orgId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Data Backup</h1>
        <p className="text-sm text-muted-foreground">
          Download a full snapshot of your synchronized Tally data.
        </p>
      </div>

      {!active ? (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">No active company selected.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="size-5" />
                Full JSON Export
              </CardTitle>
              <CardDescription>
                Download a complete JSON snapshot of all synced Ledgers and Vouchers for <strong>{active.companyName}</strong>.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg bg-amber-500/10 p-4 border border-amber-500/20">
                <div className="flex gap-3">
                  <ShieldAlert className="size-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-amber-800 dark:text-amber-500">
                      Sensitive Data Warning
                    </p>
                    <p className="text-xs text-amber-700/80 dark:text-amber-500/80">
                      This backup contains all your financial transactions in plain text. Store this file securely and do not share it with unauthorized personnel.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
            <CardFooter>
              <Button asChild className="w-full">
                <Link href="/api/export/backup" prefetch={false} target="_blank">
                  <DownloadCloud className="mr-2 size-4" />
                  Download Backup
                </Link>
              </Button>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UploadCloud className="size-5" />
                Back up to Tally
              </CardTitle>
              <CardDescription>
                Recreate every synced ledger and voucher for <strong>{active.companyName}</strong>{" "}
                inside Tally through the connector — for restoring into a fresh Tally
                install after data loss.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-4">
                <div className="flex gap-3">
                  <ShieldAlert className="size-5 shrink-0 text-amber-600 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-amber-800 dark:text-amber-500">
                      Run against an empty company
                    </p>
                    <p className="text-xs text-amber-700/80 dark:text-amber-500/80">
                      Vouchers are created fresh (Tally assigns new numbers). Running this
                      into a company that already has these vouchers will duplicate them.
                    </p>
                  </div>
                </div>
              </div>
              <RestoreToTally companyName={active.companyName} />
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
