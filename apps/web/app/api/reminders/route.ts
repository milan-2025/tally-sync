import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import {
  createReminder,
  setReminderStatus,
  deleteReminder,
} from "@/lib/repo/reminders";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";

/**
 * Follow-up reminders (on sales orders / parties). Purely OUR data — creating,
 * completing, or deleting a reminder never touches Tally.
 */

const createSchema = z.object({
  companyGuid: z.string().min(1),
  kind: z.enum(["order", "party"]),
  targetId: z.string().min(1),
  targetLabel: z.string().default(""),
  note: z.string().max(500).default(""),
  /** ISO date (yyyy-mm-dd) or full ISO datetime. */
  dueAt: z.string().min(1),
});

export async function POST(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { companyGuid, kind, targetId, targetLabel, note, dueAt } = parsed.data;

  const due = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(dueAt) ? `${dueAt}T09:00:00.000Z` : dueAt
  );
  if (Number.isNaN(due.getTime())) {
    return NextResponse.json({ error: "Invalid due date" }, { status: 400 });
  }

  const reminder = await createReminder(tenant.orgId, companyGuid, {
    kind,
    targetId,
    targetLabel,
    note,
    dueAt: due,
    createdBy: tenant.email ?? "",
  });
  await writeAudit(
    tenant,
    "reminder.create",
    `${kind} ${targetLabel || targetId} due ${due.toISOString().slice(0, 10)}`
  );
  return NextResponse.json({ ok: true, reminder });
}

const patchSchema = z.object({
  reminderId: z.string().min(1),
  status: z.enum(["open", "done"]),
});

export async function PATCH(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const ok = await setReminderStatus(
    tenant.orgId,
    parsed.data.reminderId,
    parsed.data.status
  );
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

const deleteSchema = z.object({ reminderId: z.string().min(1) });

export async function DELETE(req: Request) {
  const gate = await requireCapability("post");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const parsed = deleteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const ok = await deleteReminder(tenant.orgId, parsed.data.reminderId);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
