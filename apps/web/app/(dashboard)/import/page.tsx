"use client";

import { useState } from "react";
import { UploadCloud, File, AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import * as xlsx from "xlsx";
import { cn } from "@/lib/utils";

interface ParsedRow {
  date: string;
  voucherType: string;
  voucherNumber: string;
  ledger: string;
  debit: number;
  credit: number;
  narration: string;
}

interface VoucherGroup {
  voucherNumber: string;
  voucherType: string;
  date: string;
  narration: string;
  rows: ParsedRow[];
  totalDebit: number;
  totalCredit: number;
  isValid: boolean;
  errors: string[];
}

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [vouchers, setVouchers] = useState<VoucherGroup[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0];
    if (!uploadedFile) return;
    
    setFile(uploadedFile);
    setIsParsing(true);
    setSuccess(false);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const workbook = xlsx.read(bstr, { type: "binary" });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        
        // Convert to array of arrays
        const data = xlsx.utils.sheet_to_json(sheet, { header: 1 }) as any[][];
        
        // Skip header row
        const rows = data.slice(1).filter(row => row.length > 0 && row[0]);

        const parsedRows: ParsedRow[] = rows.map(row => ({
          date: String(row[0] || ""),
          voucherType: String(row[1] || ""),
          voucherNumber: String(row[2] || ""),
          ledger: String(row[3] || ""),
          debit: Number(row[4]) || 0,
          credit: Number(row[5]) || 0,
          narration: String(row[6] || ""),
        }));

        // Group by voucher number
        const groups = new Map<string, VoucherGroup>();
        
        parsedRows.forEach(row => {
          if (!row.voucherNumber) return;
          
          if (!groups.has(row.voucherNumber)) {
            groups.set(row.voucherNumber, {
              voucherNumber: row.voucherNumber,
              voucherType: row.voucherType,
              date: row.date,
              narration: row.narration,
              rows: [],
              totalDebit: 0,
              totalCredit: 0,
              isValid: true,
              errors: []
            });
          }
          
          const group = groups.get(row.voucherNumber)!;
          group.rows.push(row);
          group.totalDebit += row.debit;
          group.totalCredit += row.credit;
        });

        // Validate groups
        const validatedGroups = Array.from(groups.values()).map(g => {
          const errors: string[] = [];
          if (Math.abs(g.totalDebit - g.totalCredit) > 0.01) {
            errors.push(`Debits (${g.totalDebit}) do not equal Credits (${g.totalCredit})`);
          }
          if (!g.date) errors.push("Missing Date");
          if (!g.voucherType) errors.push("Missing Voucher Type");
          
          g.rows.forEach((r, idx) => {
            if (!r.ledger) errors.push(`Row ${idx + 1} is missing a Ledger`);
            if (r.debit === 0 && r.credit === 0) errors.push(`Row ${idx + 1} has zero amount`);
          });

          return {
            ...g,
            isValid: errors.length === 0,
            errors
          };
        });

        setVouchers(validatedGroups);
      } catch (error) {
        console.error("Error parsing Excel:", error);
        alert("Failed to parse the Excel file. Please ensure it matches the template format.");
      } finally {
        setIsParsing(false);
      }
    };
    reader.readAsBinaryString(uploadedFile);
  };

  const handleImport = async () => {
    const validVouchers = vouchers.filter(v => v.isValid);
    if (validVouchers.length === 0) return;

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/commands/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vouchers: validVouchers })
      });
      
      if (!res.ok) {
        const err = await res.text();
        throw new Error(err);
      }

      setSuccess(true);
      setVouchers([]);
      setFile(null);
    } catch (error: any) {
      console.error(error);
      alert(`Import failed: ${error.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasInvalid = vouchers.some(v => !v.isValid);
  const validCount = vouchers.filter(v => v.isValid).length;

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import Data</h1>
        <p className="text-sm text-muted-foreground">Upload Excel files to bulk-create entries in Tally.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Voucher Import</CardTitle>
          <CardDescription>
            Download the <a href="/api/export/template" className="text-primary hover:underline">example template</a>, fill in your voucher data, and upload it here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!file && !success && (
            <label className="flex flex-col items-center justify-center w-full h-48 border-2 border-dashed rounded-lg cursor-pointer bg-muted/50 hover:bg-muted/80 transition-colors">
              <div className="flex flex-col items-center justify-center pt-5 pb-6">
                <UploadCloud className="w-10 h-10 mb-3 text-muted-foreground" />
                <p className="mb-2 text-sm text-muted-foreground">
                  <span className="font-semibold">Click to upload</span> or drag and drop
                </p>
                <p className="text-xs text-muted-foreground">.xlsx or .xls</p>
              </div>
              <input type="file" className="hidden" accept=".xlsx, .xls" onChange={handleFileUpload} />
            </label>
          )}

          {isParsing && (
            <div className="flex justify-center p-8">
              <span className="text-muted-foreground">Parsing Excel file...</span>
            </div>
          )}

          {success && (
            <div className="flex flex-col items-center justify-center p-8 space-y-4 text-center border rounded-lg bg-success/5 border-success/20">
              <CheckCircle2 className="w-12 h-12 text-success" />
              <div className="space-y-1">
                <h3 className="font-medium text-success">Import Successful!</h3>
                <p className="text-sm text-muted-foreground">The valid vouchers have been queued for syncing to Tally.</p>
              </div>
              <Button onClick={() => setSuccess(false)} variant="outline" className="mt-4">
                Import Another File
              </Button>
            </div>
          )}

          {file && !isParsing && vouchers.length > 0 && (
            <div className="space-y-6 mt-4">
              <div className="flex items-center justify-between p-4 border rounded-lg bg-muted/30">
                <div className="flex items-center gap-3">
                  <File className="w-8 h-8 text-primary" />
                  <div>
                    <p className="font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">{vouchers.length} total vouchers found</p>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => { setFile(null); setVouchers([]); }}>
                  Cancel
                </Button>
              </div>

              {hasInvalid && (
                <div className="p-4 border rounded-lg bg-destructive/10 border-destructive/20 flex gap-3 text-destructive">
                  <AlertCircle className="w-5 h-5 shrink-0" />
                  <div className="text-sm">
                    <p className="font-medium">Some vouchers have errors and will be skipped.</p>
                    <p>Please review the highlighted rows below.</p>
                  </div>
                </div>
              )}

              <div className="border rounded-md divide-y">
                {vouchers.map((v, i) => (
                  <div key={i} className={cn("p-4", !v.isValid && "bg-destructive/5")}>
                    <div className="flex justify-between items-center mb-3">
                      <div>
                        <span className="font-semibold">{v.voucherType} - {v.voucherNumber}</span>
                        <span className="ml-3 text-xs text-muted-foreground">{v.date}</span>
                      </div>
                      {!v.isValid ? (
                        <span className="text-xs font-medium text-destructive px-2 py-1 rounded-full bg-destructive/10">
                          Error
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-success px-2 py-1 rounded-full bg-success/10">
                          Valid
                        </span>
                      )}
                    </div>
                    
                    {!v.isValid && v.errors.length > 0 && (
                      <ul className="mb-3 text-xs text-destructive list-disc list-inside">
                        {v.errors.map((e, j) => <li key={j}>{e}</li>)}
                      </ul>
                    )}

                    <div className="rounded border overflow-hidden">
                      <table className="w-full text-sm">
                        <thead className="bg-muted">
                          <tr>
                            <th className="px-3 py-2 text-left font-medium">Ledger</th>
                            <th className="px-3 py-2 text-right font-medium">Debit</th>
                            <th className="px-3 py-2 text-right font-medium">Credit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {v.rows.map((r, j) => (
                            <tr key={j}>
                              <td className="px-3 py-2">{r.ledger}</td>
                              <td className="px-3 py-2 text-right">{r.debit || "-"}</td>
                              <td className="px-3 py-2 text-right">{r.credit || "-"}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-muted/50 font-medium border-t">
                          <tr>
                            <td className="px-3 py-2 text-right text-xs">Total:</td>
                            <td className="px-3 py-2 text-right">{v.totalDebit}</td>
                            <td className="px-3 py-2 text-right">{v.totalCredit}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
        {file && !isParsing && vouchers.length > 0 && (
          <CardFooter className="flex justify-end border-t pt-6 bg-muted/10">
            <Button 
              onClick={handleImport} 
              disabled={isSubmitting || validCount === 0}
            >
              {isSubmitting ? "Importing..." : `Import ${validCount} Valid Vouchers`}
            </Button>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
