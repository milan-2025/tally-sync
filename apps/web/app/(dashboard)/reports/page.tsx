import Link from "next/link";
import {
  Scale,
  TrendingUp,
  Landmark,
  ShoppingCart,
  Tag,
  ReceiptText,
  Wallet,
  CalendarDays,
  ChevronRight,
} from "lucide-react";
import { Card } from "@/components/ui/card";

const REPORTS = [
  { href: "/reports/trial-balance", label: "Trial Balance", desc: "Every ledger, debit vs credit", icon: Scale },
  { href: "/reports/profit-loss", label: "Profit & Loss", desc: "Income vs expense, net profit", icon: TrendingUp },
  { href: "/reports/balance-sheet", label: "Balance Sheet", desc: "Assets vs liabilities", icon: Landmark },
  { href: "/reports/sales", label: "Sales Report", desc: "Sales invoices with totals", icon: Tag },
  { href: "/reports/purchase", label: "Purchase Report", desc: "Purchase bills with totals", icon: ShoppingCart },
  { href: "/reports/expenses", label: "Expense Report", desc: "Spend by expense head", icon: ReceiptText },
  { href: "/reports/outstandings", label: "Outstanding Report", desc: "Customer & vendor balances", icon: Wallet },
  { href: "/reports/cash-book", label: "Cash Book", desc: "Chronological cash transactions", icon: Wallet },
  { href: "/reports/bank-book", label: "Bank Book", desc: "Chronological bank transactions", icon: Landmark },
  { href: "/reports/day-book", label: "Day Book", desc: "Every voucher day-wise with Dr/Cr — for recreating entries", icon: CalendarDays },
  { href: "/reports/ledger-statement", label: "Ledger Statement", desc: "Drill-down statement by ledger", icon: ReceiptText },
  { href: "/reports/gst", label: "GST Report", desc: "Input vs Output tax summary", icon: Scale },
  { href: "/reports/gstr1", label: "GSTR-1", desc: "Outward supplies (B2B & B2C)", icon: Scale },
  { href: "/reports/gstr3b", label: "GSTR-3B", desc: "Monthly GST return summary", icon: Scale },
  { href: "/reports/tds", label: "TDS Report (Form 26Q)", desc: "TDS deductions by Section & PAN", icon: ReceiptText },
  { href: "/reports/daily", label: "Daily Auto-Report", desc: "Daily KPI digest", icon: TrendingUp },
];

export default function ReportsIndexPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="text-sm text-muted-foreground">
          Financial statements and reports, computed from your synced Tally data.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((r) => {
          const Icon = r.icon;
          return (
            <Link key={r.href} href={r.href}>
              <Card className="flex flex-row items-center gap-4 p-5 transition-colors hover:bg-accent">
                <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{r.label}</div>
                  <div className="truncate text-xs text-muted-foreground">{r.desc}</div>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
