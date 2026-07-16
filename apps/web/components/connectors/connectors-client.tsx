"use client";

import { useEffect, useState } from "react";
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
  Wifi,
  WifiOff,
  Stethoscope,
  CheckCircle2,
} from "lucide-react";
import type { DeviceView } from "@/lib/repo/devices";
import type { CompanyView } from "@/lib/repo/companies";
import type { ResyncProgress } from "@tally-sync/shared";

interface ResyncStatus {
  resyncRequestedAt: string | null;
  resyncProgress: ResyncProgress | null;
  resyncCompletedAt: string | null;
  lastSeenAt: string | null;
}

const PHASE_LABEL: Record<ResyncProgress["phase"], string> = {
  starting: "Starting…",
  accounts: "Syncing accounts",
  transactions: "Syncing transactions",
  done: "Completed",
};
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

// A connector reports in every ~2 min; treat it as online if seen within this
// window, and stop showing a resync as "pending" once this long has passed with
// no report (so an offline connector can't lock the button forever).
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const RESYNC_WAIT_MS = 5 * 60 * 1000;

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

  // Re-render periodically so online/offline and the resync timeout stay current
  // without a manual refresh.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Live resync progress, polled per device while a resync is running. Keyed by
  // device id. We can't use WebSockets (serverless), so this polls a light endpoint.
  const [liveStatus, setLiveStatus] = useState<
    Record<string, ResyncStatus>
  >({});
  // Which devices to actively poll (a resync was requested and not yet completed).
  const [polling, setPolling] = useState<Set<string>>(new Set());

  const beginPolling = (id: string) =>
    setPolling((s) => new Set(s).add(id));

  // Resume polling on mount for any device whose resync is still in flight (e.g. the
  // page was reloaded mid-resync). "In flight" = requested recently, not completed.
  useEffect(() => {
    const ids = initialDevices
      .filter(
        (d) =>
          d.resyncRequestedAt &&
          !d.resyncCompletedAt &&
          Date.now() - Date.parse(d.resyncRequestedAt) < 15 * 60_000
      )
      .map((d) => d.id);
    if (ids.length) setPolling(new Set(ids));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (polling.size === 0) return;
    let cancelled = false;
    const tick = async () => {
      await Promise.all(
        [...polling].map(async (id) => {
          try {
            const res = await fetch(`/api/devices/resync-status?deviceId=${id}`);
            if (!res.ok) return;
            const st = (await res.json()) as ResyncStatus;
            if (cancelled) return;
            setLiveStatus((m) => ({ ...m, [id]: st }));
            // Stop polling once the connector reports completion.
            if (st.resyncCompletedAt) {
              setPolling((s) => {
                const n = new Set(s);
                n.delete(id);
                return n;
              });
              router.refresh();
            }
          } catch {
            /* transient — keep polling */
          }
        })
      );
    };
    void tick();
    const t = setInterval(tick, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [polling, router]);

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
    if (res.ok) {
      // Optimistically show "requested" and start polling for live progress.
      setLiveStatus((m) => ({
        ...m,
        [id]: {
          resyncRequestedAt: new Date().toISOString(),
          resyncProgress: null,
          resyncCompletedAt: null,
          lastSeenAt: null,
        },
      }));
      beginPolling(id);
      router.refresh();
    }
  }

  /**
   * Ask the connector to probe Tally and report back. The connector picks the request
   * up on its next cycle (~2 min) and uploads the result, which renders below — so the
   * person at the Tally PC never needs a terminal.
   */
  async function diagnose(id: string) {
    setBusyId(id);
    const res = await fetch("/api/devices/diagnose", {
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
                const lastSeenMs = d.lastSeenAt ? Date.parse(d.lastSeenAt) : 0;
                const online = lastSeenMs > 0 && now - lastSeenMs < ONLINE_WINDOW_MS;
                const requestedMs = d.resyncRequestedAt
                  ? Date.parse(d.resyncRequestedAt)
                  : 0;
                // The connector picked it up once it reported in after the request.
                const delivered = requestedMs > 0 && lastSeenMs >= requestedMs;
                // "Pending" only within the wait window; after that we stop
                // locking the button so an offline connector can't hang it.
                const resyncPending =
                  requestedMs > 0 && !delivered && now - requestedMs < RESYNC_WAIT_MS;
                // Requested, never delivered, and the window elapsed → it didn't run.
                const resyncStalled =
                  requestedMs > 0 && !delivered && now - requestedMs >= RESYNC_WAIT_MS;
                // Diagnostic is "running" until a report lands that's newer than the
                // request (or the wait window elapses, so it can't hang forever).
                const diagReqMs = d.diagnosticRequestedAt
                  ? Date.parse(d.diagnosticRequestedAt)
                  : 0;
                const diagAtMs = d.diagnosticAt ? Date.parse(d.diagnosticAt) : 0;
                const diagnosticPending =
                  diagReqMs > 0 &&
                  diagAtMs < diagReqMs &&
                  now - diagReqMs < RESYNC_WAIT_MS;

                // Live resync status: prefer the polled value, fall back to the
                // server-rendered device. Show the bar while a resync is running or
                // just completed.
                const live = liveStatus[d.id];
                const prog = live?.resyncProgress ?? d.resyncProgress;
                const completedAt = live?.resyncCompletedAt ?? d.resyncCompletedAt;
                const requestedAt = live?.resyncRequestedAt ?? d.resyncRequestedAt;
                const resyncRunning =
                  !!requestedAt &&
                  !completedAt &&
                  now - Date.parse(requestedAt) < 15 * 60_000;
                const showResyncCard = resyncRunning || (!!completedAt && !!prog);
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
                        ) : online ? (
                          <Badge variant="success">Online</Badge>
                        ) : (
                          <Badge variant="secondary">Offline</Badge>
                        )}
                        {!revoked && resyncPending && (
                          <Badge variant="secondary">Resync pending</Badge>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        {!revoked &&
                          (online ? (
                            <Wifi className="size-3.5 text-success" />
                          ) : (
                            <WifiOff className="size-3.5" />
                          ))}
                        <span>
                          Last seen {formatRelativeTime(d.lastSeenAt)} · paired{" "}
                          {formatRelativeTime(d.createdAt)}
                        </span>
                      </div>
                      {!revoked && resyncStalled && (
                        <div className="mt-1 text-xs text-amber-600 dark:text-amber-500">
                          Resync didn’t run — the connector was offline. Click
                          Resync again once it’s back online.
                        </div>
                      )}
                    </div>
                    {!revoked && (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => resync(d.id)}
                          disabled={busyId === d.id || resyncPending}
                          title={
                            online
                              ? "Force a full reload of this connector's data"
                              : "Connector is offline — it will resync when it reconnects"
                          }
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
                          onClick={() => diagnose(d.id)}
                          disabled={busyId === d.id || diagnosticPending}
                          title="Ask this connector to check what Tally returns, and report back here"
                        >
                          {busyId === d.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Stethoscope className="size-4" />
                          )}
                          {diagnosticPending ? "Running…" : "Run diagnostic"}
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

                    {/* Resync progress — live bar while running, then completed. */}
                    {showResyncCard && (
                      <div className="w-full rounded-lg border bg-muted/30 px-3 py-2.5">
                        {completedAt ? (
                          <div className="flex items-center gap-2 text-sm">
                            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                            <span className="font-medium">Resync complete</span>
                            <span className="text-muted-foreground">
                              {prog
                                ? `· ${prog.ledgers.toLocaleString()} accounts, ${prog.vouchers.toLocaleString()} transactions`
                                : ""}{" "}
                              · {formatRelativeTime(completedAt)}
                            </span>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="flex items-center gap-1.5 font-medium">
                                <RefreshCw className="size-3.5 animate-spin" />
                                {prog
                                  ? PHASE_LABEL[prog.phase]
                                  : "Waiting for the connector…"}
                                {prog && prog.companyCount > 1 && prog.companyIndex > 0
                                  ? ` · company ${prog.companyIndex}/${prog.companyCount}`
                                  : ""}
                                {prog?.company ? ` · ${prog.company}` : ""}
                              </span>
                              <span className="tabular-nums text-muted-foreground">
                                {prog ? `${Math.round(prog.fraction * 100)}%` : ""}
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-primary transition-all duration-500"
                                style={{
                                  width: prog
                                    ? `${Math.max(4, Math.round(prog.fraction * 100))}%`
                                    : "8%",
                                }}
                              />
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {prog
                                ? `${prog.ledgers.toLocaleString()} accounts · ${prog.vouchers.toLocaleString()} transactions synced so far`
                                : "The connector will start within a couple of minutes. You can leave this page open."}
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Diagnostic result — plain text from the connector. */}
                    {(diagnosticPending || d.diagnosticReport) && (
                      <div className="w-full">
                        {diagnosticPending ? (
                          <p className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                            <Loader2 className="size-3.5 animate-spin" />
                            Asking the connector to check Tally… this takes up to a
                            couple of minutes. Leave this page open and it will appear
                            here.
                          </p>
                        ) : (
                          <details className="rounded-lg border bg-muted/30">
                            <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium">
                              Tally diagnostic — {formatRelativeTime(d.diagnosticAt)}
                            </summary>
                            <pre className="overflow-x-auto border-t px-3 py-2 text-[11px] leading-relaxed">
                              {d.diagnosticReport}
                            </pre>
                          </details>
                        )}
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
