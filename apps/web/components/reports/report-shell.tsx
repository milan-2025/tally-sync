import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PrintButton } from "./print-button";
import { ExportExcelButton } from "./export-excel-button";

export function ReportShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Link
            href="/reports"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground no-print"
          >
            <ArrowLeft className="size-4" />
            All reports
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2 no-print">
          <PrintButton />
          <ExportExcelButton />
        </div>
      </div>
      {children}
    </div>
  );
}
