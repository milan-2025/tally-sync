import { NextRequest, NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { connectToDatabase } from "@/lib/mongodb";
import { WriteCommand } from "@/lib/models";
import { randomUUID } from "crypto";

export async function POST(req: NextRequest) {
  try {
    const tenant = await getSessionTenant();
    if (!tenant) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const active = await getActiveCompany(tenant.orgId);
    if (!active) {
      return new NextResponse("No active company", { status: 400 });
    }

    const body = await req.json();
    const vouchers = body.vouchers;

    if (!Array.isArray(vouchers) || vouchers.length === 0) {
      return new NextResponse("No vouchers provided", { status: 400 });
    }

    await connectToDatabase();

    const commandsToInsert = vouchers.map((v: any) => {
      // Map ParsedRow lines to WriteVoucherPayload lines
      const lines = v.rows.map((r: any) => {
        let drCr: "dr" | "cr" = "dr";
        let amount = 0;
        
        if (r.debit > 0) {
          drCr = "dr";
          amount = r.debit;
        } else if (r.credit > 0) {
          drCr = "cr";
          amount = r.credit;
        }

        return {
          ledgerName: r.ledger,
          drCr,
          amount
        };
      });

      const payload = {
        date: v.date, // expecting YYYY-MM-DD
        voucherKind: v.voucherType, // e.g. "Journal"
        narration: v.narration || "",
        lines
      };

      return {
        orgId: tenant.orgId,
        companyGuid: active.companyGuid,
        companyName: active.companyName,
        commandId: randomUUID(),
        kind: "voucher.create",
        payload,
        status: "pending",
        createdBy: tenant.userId,
      };
    });

    await WriteCommand.insertMany(commandsToInsert);

    return NextResponse.json({ success: true, count: commandsToInsert.length });
  } catch (error: any) {
    console.error("Import API Error:", error);
    return new NextResponse(error.message || "Internal Server Error", { status: 500 });
  }
}
