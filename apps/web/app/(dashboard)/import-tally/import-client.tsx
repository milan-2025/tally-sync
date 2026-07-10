"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UploadCloud, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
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
  company: string;
}

export function ImportTallyClient({ companyName }: { companyName: string }) {
  const router = useRouter();
  const [xmls, setXmls] = useState<string[]>([]);
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [withHistory, setWithHistory] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ groups: number; ledgers: number; vouchers: number } | null>(null);

  async function onFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setError(null);
    setPreview(null);
    setDone(null);
    const texts = await Promise.all(files.map((f) => f.text()));
    setXmls(texts);
    setFileNames(files.map((f) => f.name));
  }

  async function call(action: "preview" | "commit") {
    setBusy(action);
    setError(null);
    const res = await fetch("/api/import/tally", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, xmls, withHistory }),
    });
    setBusy(null);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Something went wrong.");
      return;
    }
    if (action === "preview") setPreview(data);
    else {
      setDone(data.result);
      setPreview(null);
      router.refresh();
    }
  }

  if (done) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
          <CheckCircle2 className="size-12 text-emerald-600" />
          <div>
            <h3 className="font-medium">Import complete</h3>
            <p className="text-sm text-muted-foreground">
              {done.ledgers} ledgers, {done.groups} groups
              {done.vouchers > 0 ? `, ${done.vouchers} vouchers` : ""} imported into{" "}
              {companyName}.
            </p>
          </div>
          <Button variant="outline" onClick={() => { setDone(null); setXmls([]); setFileNames([]); }}>
            Import another file
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload Tally export</CardTitle>
        <CardDescription>
          In Tally: <strong>Export (Alt+E) → Masters → XML</strong> for the chart
          of accounts, and <strong>Display → Day Book → Export → XML</strong> for
          history. Upload one or both files. Imports into <strong>{companyName}</strong>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex h-40 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed bg-muted/50 hover:bg-muted/80">
          <UploadCloud className="mb-2 size-9 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">
            <span className="font-semibold">Click to upload</span> Tally .xml file(s)
          </span>
          <input type="file" className="hidden" accept=".xml" multiple onChange={onFiles} />
        </label>

        {fileNames.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Selected: <span className="font-medium">{fileNames.join(", ")}</span>
          </p>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={withHistory}
            onChange={(e) => setWithHistory(e.target.checked)}
            className="rounded border-input"
          />
          Import transaction history (Day Book). Otherwise only opening balances
          are brought in as a cutover snapshot.
        </label>

        {error && <p className="text-sm text-destructive">{error}</p>}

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
      </CardContent>
      <CardFooter className="gap-2">
        <Button
          variant="outline"
          disabled={xmls.length === 0 || busy !== null}
          onClick={() => call("preview")}
        >
          {busy === "preview" && <Loader2 className="size-4 animate-spin" />}
          Preview
        </Button>
        <Button
          disabled={!preview || busy !== null}
          onClick={() => call("commit")}
        >
          {busy === "commit" && <Loader2 className="size-4 animate-spin" />}
          Import
        </Button>
      </CardFooter>
    </Card>
  );
}
