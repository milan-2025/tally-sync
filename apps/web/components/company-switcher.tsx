"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

export interface SwitcherCompany {
  companyGuid: string;
  companyName: string;
  isActive: boolean;
}

/**
 * Switches the company the dashboard is viewing. All reads are scoped to the
 * active company server-side, so selecting one and refreshing re-scopes the app.
 */
export function CompanySwitcher({
  companies,
  onNavigate,
}: {
  companies: SwitcherCompany[];
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const active = companies.find((c) => c.isActive) ?? companies[0];

  if (companies.length === 0) return null;

  async function select(guid: string) {
    if (guid === active?.companyGuid) return;
    setBusy(true);
    const res = await fetch("/api/companies/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyGuid: guid }),
    });
    setBusy(false);
    if (res.ok) {
      onNavigate?.();
      router.refresh();
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex w-full items-center gap-2 rounded-lg border bg-background px-3 py-2 text-left text-sm transition-colors hover:bg-accent">
          <Building2 className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-medium">
            {active?.companyName ?? "Select company"}
          </span>
          {busy ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuLabel>Company</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {companies.map((c) => (
          <DropdownMenuItem
            key={c.companyGuid}
            onClick={() => select(c.companyGuid)}
          >
            <Check
              className={cn(
                "size-4",
                c.companyGuid === active?.companyGuid
                  ? "opacity-100"
                  : "opacity-0"
              )}
            />
            <span className="truncate">{c.companyName}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
