import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Reminder, ReminderDoc } from "@/lib/models/reminder";

/**
 * Follow-up reminders on sales orders / parties. Tenant-scoped like every repo:
 * `tenantId` is injected into every query, and nothing here touches Tally.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export interface ReminderView {
  id: string;
  kind: "order" | "party";
  targetId: string;
  targetLabel: string;
  note: string;
  dueAt: string; // ISO
  status: "open" | "done";
  overdue: boolean;
  createdBy: string;
}

function toView(d: ReminderDoc): ReminderView {
  return {
    id: d._id.toString(),
    kind: d.kind,
    targetId: d.targetId,
    targetLabel: d.targetLabel,
    note: d.note,
    dueAt: d.dueAt.toISOString(),
    status: d.status,
    overdue: d.status === "open" && d.dueAt <= new Date(),
    createdBy: d.createdBy,
  };
}

export async function createReminder(
  tenantId: string,
  companyGuid: string,
  input: {
    kind: "order" | "party";
    targetId: string;
    targetLabel: string;
    note: string;
    dueAt: Date;
    createdBy: string;
  }
): Promise<ReminderView> {
  await connectToDatabase();
  const doc = await Reminder.create({
    orgId: oid(tenantId),
    companyGuid,
    ...input,
  });
  return toView(doc);
}

/** All OPEN reminders for a company, soonest due first. */
export async function listOpenReminders(
  tenantId: string,
  companyGuid: string
): Promise<ReminderView[]> {
  await connectToDatabase();
  const docs = await Reminder.find({
    orgId: oid(tenantId),
    companyGuid,
    status: "open",
  })
    .sort({ dueAt: 1 })
    .limit(200)
    .lean();
  return docs.map(toView);
}

/** Open reminders keyed by target, so lists can badge rows that have one. */
export async function openReminderMap(
  tenantId: string,
  companyGuid: string
): Promise<Map<string, ReminderView>> {
  const all = await listOpenReminders(tenantId, companyGuid);
  // Keyed "kind:targetId"; first (soonest-due) wins.
  const map = new Map<string, ReminderView>();
  for (const r of all) {
    const key = `${r.kind}:${r.targetId}`;
    if (!map.has(key)) map.set(key, r);
  }
  return map;
}

/** Mark a reminder done (or reopen it). Returns false when it isn't ours. */
export async function setReminderStatus(
  tenantId: string,
  reminderId: string,
  status: "open" | "done"
): Promise<boolean> {
  await connectToDatabase();
  const res = await Reminder.updateOne(
    { _id: oid(reminderId), orgId: oid(tenantId) },
    { $set: { status } }
  );
  return res.matchedCount > 0;
}

/** Delete a reminder outright. Only ever touches OUR database. */
export async function deleteReminder(
  tenantId: string,
  reminderId: string
): Promise<boolean> {
  await connectToDatabase();
  const res = await Reminder.deleteOne({
    _id: oid(reminderId),
    orgId: oid(tenantId),
  });
  return res.deletedCount > 0;
}
