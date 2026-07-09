"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PrintButton() {
  return (
    <Button 
      variant="outline" 
      size="sm" 
      className="no-print" 
      onClick={() => window.print()}
    >
      <Printer className="mr-2 size-4" />
      Print / PDF
    </Button>
  );
}
