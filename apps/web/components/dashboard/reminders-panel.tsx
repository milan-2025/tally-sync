"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing, Check } from "lucide-react";
import type { ReminderView } from "@/lib/repo/reminders";
import { formatDate } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/**
 * Open follow-up reminders (set on the Sales Orders page), soonest first.
 * Overdue ones are flagged. Renders nothing when there are none due.
 */
export function RemindersPanel({ reminders }: { reminders: ReminderView[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);

  // Show overdue + due within a week; the full list lives on /orders.
  const soon = Date.now() + 7 * 86400000;
  const shown = reminders
    .filter((r) => new Date(r.dueAt).getTime() <= soon)
    .slice(0, 8);
  if (shown.length === 0) return null;

  const markDone = async (id: string) => {
    setBusyId(id);
    try {
      await fetch("/api/reminders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reminderId: id, status: "done" }),
      });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="p-0 overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <BellRing className="size-4 text-warning" />
          Reminders due
        </h2>
        <Link
          href="/orders"
          className="text-xs text-muted-foreground hover:text-foreground"
        >
          Sales Orders →
        </Link>
      </div>
      <ul className="divide-y">
        {shown.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
            <Badge variant={r.overdue ? "destructive" : "secondary"}>
              {formatDate(r.dueAt)}
            </Badge>
            <span className="min-w-0 flex-1 truncate text-sm">
              <span className="font-medium">{r.targetLabel || r.targetId}</span>
              {r.note && (
                <span className="text-muted-foreground"> — {r.note}</span>
              )}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1"
              disabled={busyId === r.id}
              onClick={() => markDone(r.id)}
            >
              <Check className="size-3.5" />
              Done
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
