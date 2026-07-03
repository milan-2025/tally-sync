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

  const downloadUrl = process.env.NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL;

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
          {downloadUrl ? (
            <Button asChild>
              <a href={downloadUrl} download>
                <Download className="size-4" />
                Download for Windows
              </a>
            </Button>
          ) : (
            <Button disabled title="Set NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL to enable">
              <Download className="size-4" />
              Download for Windows
            </Button>
          )}
          <p className="text-xs text-muted-foreground">
            {downloadUrl
              ? "Run the installer, paste a pairing code below when prompted, and pick your company."
              : "Build it with “npm run build:exe -w apps/connector”, host the installer, then set NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL."}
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
