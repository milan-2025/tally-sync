import mongoose, { Schema, Model, model, models } from "mongoose";

/**
 * A user-set follow-up reminder, attached either to a specific sales order
 * (voucher) or to a party (ledger). Lives entirely in OUR database — nothing about
 * reminders ever touches Tally.
 */
export interface ReminderDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  /** What the reminder is pinned to. */
  kind: "order" | "party";
  /** Voucher tallyGuid for kind=order; ledger/party name for kind=party. */
  targetId: string;
  /** Denormalised label so the due-list renders without joins (party or order no.). */
  targetLabel: string;
  note: string;
  dueAt: Date;
  status: "open" | "done";
  /** Email of whoever set it — shown on the due list for teams. */
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

const ReminderSchema = new Schema<ReminderDoc>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    companyGuid: { type: String, required: true },
    kind: { type: String, enum: ["order", "party"], required: true },
    targetId: { type: String, required: true },
    targetLabel: { type: String, default: "" },
    note: { type: String, default: "" },
    dueAt: { type: Date, required: true },
    status: { type: String, enum: ["open", "done"], default: "open" },
    createdBy: { type: String, default: "" },
  },
  { timestamps: true }
);

ReminderSchema.index({ orgId: 1, companyGuid: 1, status: 1, dueAt: 1 });
ReminderSchema.index({ orgId: 1, companyGuid: 1, kind: 1, targetId: 1 });

export const Reminder: Model<ReminderDoc> =
  (models.Reminder as Model<ReminderDoc>) ||
  model<ReminderDoc>("Reminder", ReminderSchema, "reminders");
