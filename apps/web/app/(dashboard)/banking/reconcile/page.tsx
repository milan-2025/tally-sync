import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { Voucher, TallyCompany } from "@/lib/models";
import { BankStatementRow } from "@/lib/models/bank-statement";
import { ReconcileClient } from "./reconcile-client";

export const metadata = {
  title: "Bank Reconciliation",
};

export default async function ReconcilePage({
  searchParams,
}: {
  searchParams: Promise<{ ledger?: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");

  const params = await searchParams;
  const ledger = params.ledger;
  if (!ledger) redirect("/banking");

  await connectToDatabase();
  
  const company = await TallyCompany.findOne({ orgId: session.user.orgId, isActive: true }).lean();
  if (!company) redirect("/banking");

  // Fetch unreconciled statement rows for this ledger
  const statementRows = await BankStatementRow.find({
    orgId: session.user.orgId,
    companyGuid: company.companyGuid,
    bankLedgerName: ledger,
    status: "unreconciled"
  }).sort({ date: 1 }).lean();

  // Fetch vouchers that involve this bank ledger
  // For simplicity, we fetch recent vouchers and filter those that don't have a bankersDate
  // on the specific ledger line.
  const rawVouchers = await Voucher.find({
    orgId: session.user.orgId,
    companyGuid: company.companyGuid,
    "entries.ledgerName": ledger
  }).sort({ date: 1 }).lean();

  const unreconciledVouchers = rawVouchers.filter(v => {
    const entry = v.entries.find(e => e.ledgerName === ledger);
    if (!entry) return false;
    // Unreconciled if it has NO bankAllocations, OR if any bankAllocation lacks bankersDate
    if (!entry.bankAllocations || entry.bankAllocations.length === 0) return true;
    return entry.bankAllocations.some(a => !a.bankersDate);
  }).map(v => {
    const entry = v.entries.find(e => e.ledgerName === ledger)!;
    return {
      _id: v._id.toString(),
      date: v.date.toISOString().slice(0, 10),
      voucherType: v.voucherType,
      voucherNumber: v.voucherNumber,
      partyName: v.partyName,
      amount: entry.amount, // Positive = Dr (Deposit to Bank), Negative = Cr (Withdrawal from Bank)
      instrumentNumber: entry.bankAllocations?.[0]?.instrumentNumber || "",
      narration: v.narration
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Reconcile: {ledger}</h1>
        <p className="text-muted-foreground">Match bank statement transactions to your Tally vouchers.</p>
      </div>

      <ReconcileClient 
        ledger={ledger} 
        statementRows={JSON.parse(JSON.stringify(statementRows))} 
        vouchers={unreconciledVouchers} 
      />
    </div>
  );
}
