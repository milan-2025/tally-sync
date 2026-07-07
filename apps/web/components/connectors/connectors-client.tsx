"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  KeyRound,
  Copy,
  Check,
  Loader2,
  PlugZap,
  Building2,
  ShieldX,
  Circle,
  Clock,
  RefreshCw,
} from "lucide-react";
import type { DeviceView } from "@/lib/repo/devices";
import type { CompanyView } from "@/lib/repo/companies";
import { cn, formatRelativeTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

export function ConnectorsClient({
  initialDevices,
  initialCompanies,
}: {
  initialDevices: DeviceView[];
  initialCompanies: CompanyView[];
}) {
  const router = useRouter();
  const [devices] = useState(initialDevices);
  const [companies] = useState(initialCompanies);

  const [code, setCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function generate() {
    setGenerating(true);
    setCopied(false);
    const res = await fetch("/api/pairing/generate", { method: "POST" });
    setGenerating(false);
    if (res.ok) {
      const data = await res.json();
      setCode(data.code);
      setExpiresAt(data.expiresAt);
    }
  }

  async function copy() {
    if (!code) return;
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function revoke(id: string) {
    if (!confirm("Revoke this connector? It will stop syncing immediately.")) return;
    setBusyId(id);
    const res = await fetch("/api/devices/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: id }),
    });
    setBusyId(null);
    if (res.ok) router.refresh();
  }

  async function resync(id: string) {
    setBusyId(id);
    const res = await fetch("/api/devices/resync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: id }),
    });
    setBusyId(null);
    if (res.ok) router.refresh();
  }

  async function selectCompany(companyGuid: string) {
    setBusyId(companyGuid);
    const res = await fetch("/api/companies/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyGuid }),
    });
    setBusyId(null);
    if (res.ok) router.refresh();
  }

  const expiryMins = expiresAt
    ? Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 60000))
    : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Pair a new connector */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-4.5 text-primary" />
            Pair a connector
          </CardTitle>
          <CardDescription>
            Generate a one-time code, then enter it in the connector on your
            Tally PC to link it to this organization.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {code ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3">
                <span className="font-mono text-lg font-semibold tracking-wider">
                  {code}
                </span>
                <Button size="sm" variant="outline" onClick={copy}>
                  {copied ? (
                    <>
                      <Check className="size-4" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="size-4" /> Copy
                    </>
                  )}
                </Button>
              </div>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock className="size-3.5" />
                Expires in ~{expiryMins} min. One-time use.
              </p>
              <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
                On the Tally PC, run:
                <code className="mt-1 block rounded bg-background px-2 py-1 font-mono text-foreground">
                  npm run dev -w apps/connector -- --pair {code}
                </code>
              </div>
              <Button variant="ghost" size="sm" onClick={generate} disabled={generating}>
                Generate another
              </Button>
            </div>
          ) : (
            <Button onClick={generate} disabled={generating}>
              {generating && <Loader2 className="size-4 animate-spin" />}
              Generate pairing code
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Company selection */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="size-4.5 text-primary" />
            Company to sync
          </CardTitle>
          <CardDescription>
            The connector syncs the company selected here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {companies.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No companies yet"
              description="Once a connector is paired and running, the Tally companies it sees appear here."
              className="border-0 py-8"
            />
          ) : (
            <div className="space-y-2">
              {companies.map((c) => (
                <button
                  key={c.companyGuid}
                  onClick={() => !c.isActive && selectCompany(c.companyGuid)}
                  disabled={busyId === c.companyGuid}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                    c.isActive
                      ? "border-primary bg-primary/5"
                      : "hover:bg-accent"
                  )}
                >
                  <Circle
                    className={cn(
                      "size-4 shrink-0",
                      c.isActive
                        ? "fill-primary text-primary"
                        : "text-muted-foreground"
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {c.companyName}
                  </span>
                  {busyId === c.companyGuid && (
                    <Loader2 className="size-4 animate-spin text-muted-foreground" />
                  )}
                  {c.isActive && <Badge>Active</Badge>}
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Devices */}
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PlugZap className="size-4.5 text-primary" />
            Devices
          </CardTitle>
          <CardDescription>
            Connectors linked to this organization.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {devices.length === 0 ? (
            <EmptyState
              icon={PlugZap}
              title="No devices paired"
              description="Generate a pairing code above and enter it in the connector to link your first device."
              className="m-6 border-0"
            />
          ) : (
            <div className="divide-y border-t">
              {devices.map((d) => {
                const revoked = !!d.revokedAt;
                // Requested but the connector hasn't reported back since → pending.
                const resyncPending =
                  !!d.resyncRequestedAt &&
                  (!d.lastSeenAt || d.lastSeenAt < d.resyncRequestedAt);
                return (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center gap-3 px-6 py-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">{d.label}</span>
                        {revoked ? (
                          <Badge variant="destructive">Revoked</Badge>
                        ) : (
                          <Badge variant="success">Active</Badge>
                        )}
                        {!revoked && resyncPending && (
                          <Badge variant="secondary">Resync pending</Badge>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        Last seen {formatRelativeTime(d.lastSeenAt)} · paired{" "}
                        {formatRelativeTime(d.createdAt)}
                      </div>
                    </div>
                    {!revoked && (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => resync(d.id)}
                          disabled={busyId === d.id || resyncPending}
                          title="Force a full reload of this connector's data"
                        >
                          {busyId === d.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <RefreshCw className="size-4" />
                          )}
                          {resyncPending ? "Requested" : "Resync"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => revoke(d.id)}
                          disabled={busyId === d.id}
                          className="text-destructive hover:text-destructive"
                        >
                          {busyId === d.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <ShieldX className="size-4" />
                          )}
                          Revoke
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
