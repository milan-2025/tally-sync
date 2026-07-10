import { NextRequest, NextResponse } from "next/server";
import { listActiveCompaniesAllOrgs } from "@/lib/repo/companies";
import { listTeam } from "@/lib/repo/team";
import { dailyReport, exportCompanyData } from "@/lib/repo/statements";

// We want this cron job to run as a serverless edge or standard function on a schedule.
// For Vercel, maxDuration can be configured if needed.
export const maxDuration = 60; // 1 minute max duration for the cron job

const formatCurrency = (amount: number) => {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
};

export async function GET(req: NextRequest) {
  // 1. Verify cron secret (if provided by Vercel)
  const authHeader = req.headers.get("authorization");
  if (
    process.env.CRON_SECRET &&
    authHeader !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  // Allow manual override for testing via query param if needed (only if authorized)
  const isTest = req.nextUrl.searchParams.get("test") === "true";

  if (!process.env.BREVO_API_KEY) {
    console.error("BREVO_API_KEY is not set.");
    return new NextResponse("Brevo API key not configured", { status: 500 });
  }

  try {
    // 2. Fetch all active companies (system-level fan-out; guarded by CRON_SECRET)
    const activeCompanies = await listActiveCompaniesAllOrgs();
    if (!activeCompanies.length) {
      return NextResponse.json({ message: "No active companies found." });
    }

    let emailsSent = 0;

    // 3. Process each company
    for (const company of activeCompanies) {
      // Aggregate report data
      const data = await dailyReport(company.orgId, company.companyGuid);

      // Fetch all users in this organization
      const users = await listTeam(company.orgId);
      if (!users.length) continue;

      const recipientList = users.map((u) => ({
        email: u.email,
        name: u.name || "User",
      }));

      // Construct HTML Email
      const htmlContent = `
        <div style="font-family: sans-serif; max-w-xl; margin: 0 auto; color: #333;">
          <h2 style="color: #0f172a;">Daily Auto-Report</h2>
          <p>Here is your daily KPI digest for <strong>${company.companyName}</strong>:</p>
          
          <table style="width: 100%; border-collapse: collapse; margin-top: 20px;">
            <tbody>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Today's Sales</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #10b981; font-weight: bold;">${formatCurrency(data.todaySales)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Today's Purchases</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #ef4444; font-weight: bold;">${formatCurrency(data.todayPurchases)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Today's Expenses</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #f59e0b; font-weight: bold;">${formatCurrency(data.todayExpenses)}</td>
              </tr>
              <tr style="background-color: #f8fafc;">
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">Today's Profit</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold;">${formatCurrency(data.todayProfit)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Cash Balance</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold;">${formatCurrency(data.cashBalance)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Bank Balance</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold;">${formatCurrency(data.bankBalance)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Pending Collections</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #10b981; font-weight: bold;">${formatCurrency(data.pendingCollections)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; font-weight: 500;">Pending Payments</td>
                <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #ef4444; font-weight: bold;">${formatCurrency(data.pendingPayments)}</td>
              </tr>
            </tbody>
          </table>
          <p style="font-size: 12px; color: #64748b; margin-top: 30px;">
            You are receiving this email because you are a user in ${company.companyName} on Tally Sync.
          </p>
        </div>
      `;

      // Generate Backup JSON
      const backupData = await exportCompanyData(company.orgId.toString(), company.companyGuid);
      const backupBuffer = Buffer.from(JSON.stringify(backupData, null, 2), "utf-8");
      const backupBase64 = backupBuffer.toString("base64");
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `tallysync-backup-${company.companyName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}-${dateStr}.json`;

      // 4. Send email via Brevo REST API
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": process.env.BREVO_API_KEY,
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify({
          sender: { name: "Tally Sync", email: "reports@tallysync.com" },
          to: recipientList,
          subject: `Daily Report: ${company.companyName}`,
          htmlContent: htmlContent,
          attachment: [
            {
              content: backupBase64,
              name: filename,
            }
          ]
        }),
      });

      if (!res.ok) {
        console.error("Brevo API error:", await res.text());
      } else {
        emailsSent++;
      }
    }

    return NextResponse.json({
      success: true,
      message: `Processed ${activeCompanies.length} companies, sent ${emailsSent} emails.`,
    });
  } catch (error: any) {
    console.error("Cron Error:", error);
    return new NextResponse(error.message || "Internal Server Error", {
      status: 500,
    });
  }
}
