import { redirect } from "next/navigation";
import { ScrollText } from "lucide-react";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { listAudit } from "@/lib/repo/audit";
import { formatRelativeTime } from "@/lib/utils";
import { EmptyState } from "@/components/empty-state";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

const ACTION_LABELS: Record<string, string> = {
  "voucher.create": "Voucher",
  "master.create": "Master",
  "company.select": "Company switched",
  "connector.resync": "Resync",
  "connector.revoke": "Connector revoked",
  "connector.pairing_code": "Pairing code",
  "team.add": "Teammate added",
  "team.role": "Role changed",
};

export default async function AuditPage() {
  const tenant = await getSessionTenant();
  if (!tenant) redirect("/login");
  if (!can(tenant.role, "manage")) redirect("/dashboard");

  const logs = await listAudit(tenant.orgId, 100);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          A record of who created what and when.
        </p>
      </div>

      {logs.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="Nothing logged yet"
          description="Actions like creating vouchers, masters and managing connectors will appear here."
        />
      ) : (
        <Card className="divide-y p-0 overflow-hidden">
          {logs.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Badge variant="outline" className="shrink-0">
                {ACTION_LABELS[l.action] ?? l.action}
              </Badge>
              <span className="min-w-0 flex-1 truncate text-sm">{l.detail}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {l.userEmail}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatRelativeTime(l.createdAt)}
              </span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
