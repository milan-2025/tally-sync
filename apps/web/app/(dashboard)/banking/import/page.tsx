import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, TallyCompany } from "@/lib/models";
import { ImportForm } from "./import-form";

export const metadata = {
  title: "Import Bank Statement",
};

export default async function ImportBankStatementPage() {
  const session = await auth();
  if (!session) redirect("/login");

  await connectToDatabase();
  
  const company = await TallyCompany.findOne({ orgId: session.user.orgId, isActive: true }).lean();
  if (!company) {
    redirect("/banking");
  }

  // Find bank ledgers
  const bankLedgers = await Ledger.find({
    orgId: session.user.orgId,
    companyGuid: company.companyGuid,
    parent: { $regex: /Bank/i }
  })
    .sort({ name: 1 })
    .lean();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Import Statement</h1>
        <p className="text-muted-foreground">Upload CSV or Excel statements from your bank.</p>
      </div>

      <ImportForm bankLedgers={bankLedgers.map(l => l.name)} />
    </div>
  );
}
