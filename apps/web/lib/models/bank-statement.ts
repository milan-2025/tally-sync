import mongoose, { Schema, Model, model, models } from "mongoose";

export interface BankStatementRowDoc {
  _id: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  companyGuid: string;
  bankLedgerName: string;
  date: Date;
  description: string;
  refNumber: string;
  withdrawal: number;
  deposit: number;
  balance: number;
  status: "unreconciled" | "reconciled";
  matchedVoucherId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const BankStatementRowSchema = new Schema<BankStatementRowDoc>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
  companyGuid: { type: String, required: true },
  bankLedgerName: { type: String, required: true },
  date: { type: Date, required: true },
  description: { type: String, default: "" },
  refNumber: { type: String, default: "" },
  withdrawal: { type: Number, default: 0 },
  deposit: { type: Number, default: 0 },
  balance: { type: Number, default: 0 },
  status: { type: String, enum: ["unreconciled", "reconciled"], default: "unreconciled" },
  matchedVoucherId: { type: Schema.Types.ObjectId, ref: "Voucher" },
}, { timestamps: true });

BankStatementRowSchema.index({ orgId: 1, companyGuid: 1, bankLedgerName: 1 });

export const BankStatementRow: Model<BankStatementRowDoc> =
  (models.BankStatementRow as Model<BankStatementRowDoc>) ||
  model<BankStatementRowDoc>("BankStatementRow", BankStatementRowSchema, "bank_statements");
