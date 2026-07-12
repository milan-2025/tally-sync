"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Loader2,
  AlertCircle,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldAlert,
  Cloud,
} from "lucide-react";
import {
  getHelperStatus,
  pullFromHelper,
  HelperUnavailableError,
  HELPER_DOWNLOAD_URL,
  type HelperStatus,
} from "@/lib/import-helper-client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";

interface Preview {
  counts: { groups: number; ledgers: number; vouchers: number };
  warnings: string[];
}

type Phase = "checking" | "no-helper" | "ready" | "done";

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function ConnectTally({ platformCompany }: { platformCompany: string }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("checking");
  const [status, setStatus] = useState<HelperStatus | null>(null);
  const [ack, setAck] = useState(false);
  const [remote, setRemote] = useState(false);
  const [withHistory, setWithHistory] = useState(true);
  const [xmls, setXmls] = useState<string[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<null | "pull" | "preview" | "commit">(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Preview["counts"] | null>(null);

  const check = useCallback(async () => {
    setPhase("checking");
    setError(null);
    try {
      const s = await getHelperStatus();
      setStatus(s);
      setPhase("ready");
    } catch (err) {
      if (err instanceof HelperUnavailableError) setPhase("no-helper");
      else {
        setError(err instanceof Error ? err.message : "Unexpected error.");
        setPhase("ready");
      }
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  const tallyCompany = status?.tallyCompany ?? null;
  const isMatch = !!tallyCompany && norm(tallyCompany) === norm(platformCompany);
  const canProceed = phase === "ready" && !!tallyCompany && (isMatch || ack) && !busy;

  async function connectAndPreview() {
    setBusy("pull");
    setError(null);
    try {
      const pull = await pullFromHelper();
      if (!pull.ok || !pull.xmls) {
        setError(pull.error || "Could not read data from Tally.");
        setBusy(null);
        return;
      }
      setXmls(pull.xmls);
      const isRemote = !!pull.remote;
      setRemote(isRemote);
      if (isRemote) setWithHistory(false); // remote = masters/opening-balances only

      // Preview via the existing importer.
      setBusy("preview");
      const res = await fetch("/api/import/tally", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          xmls: pull.xmls,
          withHistory: isRemote ? false : withHistory,
          tallyCompany: pull.tallyCompany,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not read the Tally data.");
      } else {
        setPreview({ counts: data.counts, warnings: data.warnings ?? [] });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not read data from Tally."
      );
    } finally {
      setBusy(null);
    }
  }

  async function commit() {
    if (!xmls) return;
    setBusy("commit");
    setError(null);
    try {
      const res = await fetch("/api/import/tally", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "commit",
          xmls,
          withHistory: remote ? false : withHistory,
          tallyCompany,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Import failed.");
      } else {
        setDone(data.result);
        setPhase("done");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(null);
    }
  }

  // --- Success -------------------------------------------------------------
  if (phase === "done" && done) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
          <CheckCircle2 className="size-12 text-emerald-600" />
          <div>
            <h3 className="font-medium">Import complete</h3>
            <p className="text-sm text-muted-foreground">
              {done.ledgers} ledgers, {done.groups} groups
              {done.vouchers > 0 ? `, ${done.vouchers} vouchers` : ""} imported into{" "}
              {platformCompany}.
              {remote && done.vouchers === 0
                ? " Transaction history wasn't included (remote company)."
                : ""}
            </p>
          </div>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Done
          </Button>
        </CardContent>
      </Card>
    );
  }

  // --- Checking ------------------------------------------------------------
  if (phase === "checking") {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Looking for the Import Helper on
          this computer…
        </CardContent>
      </Card>
    );
  }

  // --- Helper not running --------------------------------------------------
  if (phase === "no-helper") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Connect to Tally</CardTitle>
          <CardDescription>
            To read your company straight from Tally, run the small Import Helper on
            the computer where TallyPrime is open.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>Download the Import Helper and double-click it. A small window opens — leave it running.</li>
            <li>
              In TallyPrime, open the company you want to import, and enable
              connectivity (<strong>F1 → Settings → Connectivity → TallyPrime acts
              as Server</strong>, port 9000).
            </li>
            <li>Come back here and click <strong>Re-check</strong>.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a href={HELPER_DOWNLOAD_URL} target="_blank" rel="noreferrer">
                <Download className="size-4" /> Download Import Helper
              </a>
            </Button>
            <Button variant="outline" onClick={() => void check()}>
              <RefreshCw className="size-4" /> Re-check
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // --- Helper running: confirmation gate -----------------------------------
  const helperReachableButTallyDown = status && !status.reachable;
  const ambiguous = status?.loadedCompanies && status.loadedCompanies.length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect to Tally</CardTitle>
        <CardDescription>
          Imports <strong>the company open in TallyPrime</strong> into{" "}
          <strong>{platformCompany}</strong>. One company at a time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Tally unreachable (helper up, but no Tally / no company) */}
        {helperReachableButTallyDown && (
          <Blocker tone="amber">
            {status?.error ||
              "Can't reach TallyPrime. Open Tally, enable connectivity (port 9000), and open a company."}
          </Blocker>
        )}

        {/* Multiple companies loaded — active one ambiguous */}
        {!helperReachableButTallyDown && ambiguous && !tallyCompany && (
          <Blocker tone="amber">
            {status?.error ||
              "Several companies are open in Tally. Keep only the one you want to import open, then re-check."}
          </Blocker>
        )}

        {/* Match */}
        {tallyCompany && isMatch && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <div>
              Detected in Tally: <strong>{tallyCompany}</strong> → importing into{" "}
              <strong>{platformCompany}</strong>.
            </div>
          </div>
        )}

        {/* Mismatch — blocking, requires acknowledgement */}
        {tallyCompany && !isMatch && (
          <div className="space-y-3 rounded-lg border-2 border-destructive/60 bg-destructive/10 p-4 text-sm">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 size-5 shrink-0 text-destructive" />
              <div>
                <p className="font-semibold text-destructive">These don&apos;t match.</p>
                <p className="mt-1">
                  Tally has <strong>{tallyCompany}</strong> open, but you&apos;re
                  importing into <strong>{platformCompany}</strong>. Importing now
                  will put {tallyCompany}&apos;s data into {platformCompany}&apos;s
                  books.
                </p>
                <p className="mt-1 text-muted-foreground">
                  To fix: open the right company in Tally (or switch the active
                  company here) and re-check.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                className="rounded border-input"
              />
              I understand — import {tallyCompany} into {platformCompany} anyway.
            </label>
          </div>
        )}

        {/* Remote-company note (shown after pull) */}
        {remote && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <Cloud className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div>
              <strong>Remote company.</strong> This company is accessed over
              Tally.NET, so only your <strong>accounts and opening balances</strong>
              can be imported — not transaction history. To bring in history too,
              run the Import Helper on the computer where this company&apos;s data is
              stored.
            </div>
          </div>
        )}

        {/* History toggle — hidden/forced off for remote companies */}
        {!remote && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={withHistory}
              onChange={(e) => setWithHistory(e.target.checked)}
              className="rounded border-input"
            />
            Import transaction history (day book). Otherwise only opening balances
            are brought in as a cutover snapshot.
          </label>
        )}

        {/* Preview result */}
        {preview && (
          <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
            <p className="text-sm">
              Found <strong>{preview.counts.ledgers}</strong> ledgers,{" "}
              <strong>{preview.counts.groups}</strong> groups,{" "}
              <strong>{preview.counts.vouchers}</strong> vouchers.
            </p>
            {preview.warnings.length > 0 && (
              <div className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <ul className="space-y-1">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>

      <CardFooter className="gap-2">
        <Button variant="ghost" onClick={() => void check()} disabled={!!busy}>
          <RefreshCw className="size-4" /> Re-check
        </Button>
        <div className="flex-1" />
        {!preview ? (
          <Button onClick={connectAndPreview} disabled={!canProceed}>
            {(busy === "pull" || busy === "preview") && (
              <Loader2 className="size-4 animate-spin" />
            )}
            Connect &amp; preview
          </Button>
        ) : (
          <Button onClick={commit} disabled={!!busy}>
            {busy === "commit" && <Loader2 className="size-4 animate-spin" />}
            Import into {platformCompany}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

function Blocker({
  tone,
  children,
}: {
  tone: "amber" | "red";
  children: React.ReactNode;
}) {
  const cls =
    tone === "amber"
      ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
      : "border-destructive/60 bg-destructive/10 text-destructive";
  return (
    <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${cls}`}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
