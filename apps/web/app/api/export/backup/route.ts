import { NextRequest, NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { can } from "@/lib/permissions";
import { getActiveCompany } from "@/lib/repo/companies";
import { connectToDatabase } from "@/lib/mongodb";
import { Ledger, Voucher } from "@/lib/models";

export async function GET(req: NextRequest) {
  try {
    const tenant = await getSessionTenant();
    if (!tenant) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    // Only managers or admins can export the full database backup
    if (!can(tenant.role, "manage")) {
      return new NextResponse("Forbidden: Requires manage or admin capability", { status: 403 });
    }

    const active = await getActiveCompany(tenant.orgId);
    if (!active) {
      return new NextResponse("No active company", { status: 400 });
    }

    await connectToDatabase();

    const [ledgers, vouchers] = await Promise.all([
      Ledger.find({ orgId: tenant.orgId, companyGuid: active.companyGuid }).lean(),
      Voucher.find({ orgId: tenant.orgId, companyGuid: active.companyGuid }).lean(),
    ]);

    const backupData = {
      timestamp: new Date().toISOString(),
      company: {
        name: active.companyName,
        guid: active.companyGuid,
      },
      exportBy: tenant.email,
      data: {
        ledgers,
        vouchers,
      },
    };

    const jsonString = JSON.stringify(backupData, null, 2);
    
    // Create a safe filename using the company name and current date
    const safeCompanyName = active.companyName.replace(/[^a-z0-9]/gi, '-').toLowerCase();
    const dateStr = new Date().toISOString().split('T')[0];
    const filename = `tallysync-backup-${safeCompanyName}-${dateStr}.json`;

    return new NextResponse(jsonString, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error: any) {
    console.error("Backup Export Error:", error);
    return new NextResponse(error.message || "Internal Server Error", { status: 500 });
  }
}
