"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ExportExcelButton({ reportPath }: { reportPath?: string }) {
  // If reportPath is provided, we can trigger the API route. If not, we could try to guess from the URL.
  // We'll require the parent to pass the API endpoint or report identifier.
  const handleExport = () => {
    if (reportPath) {
      window.location.href = `/api/export/excel?report=${reportPath}`;
    } else {
      // Fallback: guess report from current pathname
      const path = window.location.pathname.split("/").pop();
      const search = window.location.search;
      window.location.href = `/api/export/excel?report=${path}${search ? `&${search.slice(1)}` : ""}`;
    }
  };

  return (
    <Button 
      variant="default" 
      size="sm" 
      className="no-print bg-emerald-600 hover:bg-emerald-700" 
      onClick={handleExport}
    >
      <Download className="mr-2 size-4" />
      Export Excel
    </Button>
  );
}
