"use client";

import { useState } from "react";
import { Zap, UploadCloud } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConnectTally } from "@/components/import/connect-tally";
import { ImportTallyClient } from "./import-client";

/**
 * Two ways to bring a Tally company in:
 *  - Connect to Tally (recommended): the local Import Helper pulls it directly.
 *  - Upload XML: the manual Alt+E export fallback.
 */
export function ImportTabs({ companyName }: { companyName: string }) {
  const [tab, setTab] = useState<"connect" | "upload">("connect");

  return (
    <div className="space-y-5">
      <div className="inline-flex rounded-lg border p-0.5 text-sm">
        {(
          [
            ["connect", "Connect to Tally", Zap],
            ["upload", "Upload XML file", UploadCloud],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors",
              tab === key
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === "connect" ? (
        <ConnectTally platformCompany={companyName} />
      ) : (
        <ImportTallyClient companyName={companyName} />
      )}
    </div>
  );
}
