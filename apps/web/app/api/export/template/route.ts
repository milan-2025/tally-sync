import { NextRequest, NextResponse } from "next/server";
import * as xlsx from "xlsx";

export async function GET(req: NextRequest) {
  try {
    const data = [
      ["Date", "Voucher Type", "Voucher Number", "Ledger", "Debit", "Credit", "Narration"],
      ["2024-04-01", "Journal", "J-001", "Rent Expense", 5000, "", "April Rent"],
      ["2024-04-01", "Journal", "J-001", "HDFC Bank", "", 5000, "April Rent"],
      ["2024-04-02", "Receipt", "R-001", "Cash", 10000, "", "Consulting Fees"],
      ["2024-04-02", "Receipt", "R-001", "Consulting Income", "", 10000, "Consulting Fees"],
    ];

    const worksheet = xlsx.utils.aoa_to_sheet(data);
    
    // Auto-size columns slightly for better UX
    const wscols = [
      {wch: 12}, // Date
      {wch: 15}, // Voucher Type
      {wch: 15}, // Voucher Number
      {wch: 20}, // Ledger
      {wch: 10}, // Debit
      {wch: 10}, // Credit
      {wch: 30}, // Narration
    ];
    worksheet['!cols'] = wscols;

    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, "Voucher Template");

    const buf = xlsx.write(workbook, { type: "buffer", bookType: "xlsx" });

    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="tally-sync-voucher-template.xlsx"`,
      },
    });
  } catch (error) {
    console.error("Template Export Error:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
