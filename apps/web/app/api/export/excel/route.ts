import { NextRequest, NextResponse } from "next/server";
import { getSessionTenant } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import * as xlsx from "xlsx";
import {
  cashBook,
  bankBook,
  ledgerStatement,
  gstReport,
  profitAndLoss,
  trialBalance,
  getDayBook,
} from "@/lib/repo/statements";

export async function GET(req: NextRequest) {
  try {
    const tenant = await getSessionTenant();
    if (!tenant) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const active = await getActiveCompany(tenant.orgId);
    if (!active) {
      return new NextResponse("No active company", { status: 400 });
    }

    const { searchParams } = req.nextUrl;
    const reportType = searchParams.get("report");

    let data: any[][] = [];
    let sheetName = "Report";

    // Build the 2D array for the Excel file based on the report type
    switch (reportType) {
      case "cash-book": {
        const { openingBalance, rows, closingBalance } = await cashBook(tenant.orgId, active.companyGuid);
        sheetName = "Cash Book";
        data.push(["Date", "Particulars", "Vch Type", "Vch No.", "Debit", "Credit", "Balance"]);
        data.push(["", "Opening Balance", "", "", "", "", openingBalance]);
        rows.forEach((r: any) => {
          data.push([
            new Date(r.date).toLocaleDateString(),
            r.particulars,
            r.voucherTypeName,
            r.voucherNumber,
            r.debit || "",
            r.credit || "",
            r.runningBalance,
          ]);
        });
        data.push(["", "Closing Balance", "", "", "", "", closingBalance]);
        break;
      }
      case "bank-book": {
        const bank = searchParams.get("bank") || undefined;
        const { openingBalance, rows, closingBalance } = await bankBook(tenant.orgId, active.companyGuid, bank);
        sheetName = "Bank Book";
        data.push(["Date", "Particulars", "Vch Type", "Vch No.", "Debit", "Credit", "Balance"]);
        data.push(["", "Opening Balance", "", "", "", "", openingBalance]);
        rows.forEach((r: any) => {
          data.push([
            new Date(r.date).toLocaleDateString(),
            r.particulars,
            r.voucherTypeName,
            r.voucherNumber,
            r.debit || "",
            r.credit || "",
            r.runningBalance,
          ]);
        });
        data.push(["", "Closing Balance", "", "", "", "", closingBalance]);
        break;
      }
      case "ledger-statement": {
        const ledger = searchParams.get("ledger");
        if (!ledger) {
          return new NextResponse("Missing ledger parameter", { status: 400 });
        }
        const { openingBalance, rows, closingBalance } = await ledgerStatement(tenant.orgId, active.companyGuid, ledger);
        sheetName = `Statement - ${ledger.substring(0, 15)}`; // sheet names max 31 chars
        data.push(["Date", "Particulars", "Vch Type", "Vch No.", "Debit", "Credit", "Balance"]);
        data.push(["", "Opening Balance", "", "", "", "", openingBalance]);
        rows.forEach((r: any) => {
          data.push([
            new Date(r.date).toLocaleDateString(),
            r.particulars,
            r.voucherTypeName,
            r.voucherNumber,
            r.debit || "",
            r.credit || "",
            r.runningBalance,
          ]);
        });
        data.push(["", "Closing Balance", "", "", "", "", closingBalance]);
        break;
      }
      case "gst": {
        const group = searchParams.get("group") || "Duties & Taxes";
        const summary = await gstReport(tenant.orgId, active.companyGuid, group);
        sheetName = "GST Report";
        data.push(["Ledger", "Output Tax (Sales)", "Input Tax (Purchase)", "Net Payable"]);
        summary.ledgers.forEach((l: any) => {
          data.push([l.ledger, l.outputTax || "", l.inputTax || "", l.netPayable]);
        });
        data.push(["Total", summary.totalOutput, summary.totalInput, summary.netPayable]);
        break;
      }
      case "profit-loss": {
        const pnl = await profitAndLoss(tenant.orgId, active.companyGuid);
        sheetName = "Profit & Loss";
        data.push(["Category", "Type", "Amount"]);
        pnl.expense.forEach((e: any) => data.push([e.name, "Expense", e.amount]));
        pnl.income.forEach((i: any) => data.push([i.name, "Income", i.amount]));
        data.push(["Total Expense", "", pnl.totalExpense]);
        data.push(["Total Income", "", pnl.totalIncome]);
        data.push(["Net Profit", "", pnl.netProfit]);
        break;
      }
      case "trial-balance": {
        const tb = await trialBalance(tenant.orgId, active.companyGuid);
        sheetName = "Trial Balance";
        data.push(["Group", "Debit", "Credit", "Closing Balance"]);
        tb.rows.forEach((g: any) => {
          data.push([g.name, g.debit || "", g.credit || "", g.closingBalance]);
        });
        data.push(["Total", tb.totalDr, tb.totalCr, ""]);
        break;
      }
      case "day-book": {
        const from = searchParams.get("from") || undefined;
        const to = searchParams.get("to") || undefined;
        const { days } = await getDayBook(tenant.orgId, active.companyGuid, {
          start: from ? new Date(`${from}T00:00:00.000Z`) : undefined,
          end: to ? new Date(`${to}T23:59:59.999Z`) : undefined,
        });
        sheetName = "Day Book";
        // Columns match the /import template so this sheet is re-importable, and the
        // voucher meta repeats on every line so each row is self-describing.
        data.push(["Date", "Voucher Type", "Voucher No", "Ledger", "Debit", "Credit", "Narration"]);
        for (const day of days) {
          for (const v of day.vouchers) {
            for (const l of v.lines) {
              data.push([
                day.date,
                v.voucherType,
                v.voucherNumber,
                l.ledgerName,
                l.debit || "",
                l.credit || "",
                v.narration,
              ]);
            }
          }
        }
        break;
      }
      default:
        return new NextResponse("Invalid report type", { status: 400 });
    }

    // Convert array to sheet
    const worksheet = xlsx.utils.aoa_to_sheet(data);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, sheetName);

    // Generate buffer
    const buf = xlsx.write(workbook, { type: "buffer", bookType: "xlsx" });

    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${reportType}-${new Date().toISOString().split("T")[0]}.xlsx"`,
      },
    });
  } catch (error) {
    console.error("Export Error:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
