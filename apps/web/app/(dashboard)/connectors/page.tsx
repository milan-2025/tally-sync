import { redirect } from "next/navigation";
import { Download, Monitor } from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { listDevices } from "@/lib/repo/devices";
import { listCompanies } from "@/lib/repo/companies";
import { ConnectorsClient } from "@/components/connectors/connectors-client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function ConnectorsPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");

  const [devices, companies] = await Promise.all([
    listDevices(tenant.orgId),
    listCompanies(tenant.orgId),
  ]);

  // Defaults to the latest GitHub Release asset (published by the
  // release-connector workflow). Override with NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL.
  const downloadUrl =
    process.env.NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL ||
    "https://github.com/milan-2025/tally-sync/releases/latest/download/TallySyncConnectorSetup.exe";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Connectors</h1>
        <p className="text-sm text-muted-foreground">
          Pair the connector on your Tally PC, choose a company, and manage devices.
        </p>
      </div>

      {/* Step 1 — download the installer */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Monitor className="size-4.5 text-primary" />
            Install the connector on your Tally PC
          </CardTitle>
          <CardDescription>
            A small Windows program that reads TallyPrime and syncs it here. It
            runs as a background service and needs no separate Node.js install.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button asChild>
            <a href={downloadUrl}>
              <Download className="size-4" />
              Download for Windows
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">
            Run the installer and paste a pairing code (generate one below) when
            prompted. It links to your Tally and starts syncing automatically.
          </p>
        </CardContent>
      </Card>

      <ConnectorsClient
        initialDevices={devices}
        initialCompanies={companies}
      />
    </div>
  );
}
