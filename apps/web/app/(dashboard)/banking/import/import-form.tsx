"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { Loader2, Upload, AlertCircle, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { importBankStatement, type ImportRow } from "./actions";

export function ImportForm({ bankLedgers }: { bankLedgers: string[] }) {
  const router = useRouter();
  const [ledger, setLedger] = useState(bankLedgers[0] || "");
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const [previewRows, setPreviewRows] = useState<ImportRow[]>([]);

  // Simple auto-mapper for standard columns
  function parseDate(d: any): string | null {
    if (!d) return null;
    if (typeof d === "number") {
      // Excel serial date
      const date = new Date((d - (25567 + 2)) * 86400 * 1000); // quick approx for excel date
      return date.toISOString().slice(0,10);
    }
    // Try to parse string DD/MM/YYYY or similar
    const str = String(d).trim();
    // basic match DD/MM/YY or DD/MM/YYYY or DD-MM-YYYY
    const m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (m) {
      let [_, d, mnt, y] = m;
      if (y.length === 2) y = "20" + y; // approx
      return `${y}-${mnt.padStart(2,"0")}-${d.padStart(2,"0")}`;
    }
    const dt = new Date(str);
    if (!isNaN(dt.getTime())) return dt.toISOString().slice(0,10);
    return null;
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setFile(f || null);
    setPreviewRows([]);
    setError(null);
  }

  async function handleParse() {
    if (!file) return;
    setParsing(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 }); // array of arrays

      // Simple heuristic: find header row
      // We look for a row with something that looks like "Date", "Description", "Amount" / "Withdrawal"
      let headerIdx = -1;
      let colMap = { date: -1, desc: -1, ref: -1, wd: -1, dep: -1, bal: -1, amt: -1 };
      
      for (let i = 0; i < Math.min(rawRows.length, 20); i++) {
        const row = rawRows[i];
        if (!Array.isArray(row)) continue;
        
        let foundDate = -1;
        let foundDesc = -1;
        let foundWd = -1;
        let foundDep = -1;
        let foundAmt = -1;

        for (let c = 0; c < row.length; c++) {
          const val = String(row[c]).toLowerCase().trim();
          if (val.includes("date") && !val.includes("value")) foundDate = c;
          else if (val.includes("narration") || val.includes("particular") || val.includes("description") || val.includes("remarks")) foundDesc = c;
          else if (val.includes("withdrawal") || val.includes("dr") || val.includes("debit")) foundWd = c;
          else if (val.includes("deposit") || val.includes("cr") || val.includes("credit")) foundDep = c;
          else if (val.includes("amount")) foundAmt = c;
        }

        if (foundDate >= 0 && foundDesc >= 0 && (foundWd >= 0 || foundAmt >= 0)) {
          headerIdx = i;
          colMap.date = foundDate;
          colMap.desc = foundDesc;
          colMap.wd = foundWd;
          colMap.dep = foundDep;
          colMap.amt = foundAmt;
          break;
        }
      }

      if (headerIdx === -1) {
        throw new Error("Could not auto-detect columns. Please ensure columns include Date, Description, and Withdrawal/Deposit.");
      }

      const rows: ImportRow[] = [];
      for (let i = headerIdx + 1; i < rawRows.length; i++) {
        const row = rawRows[i];
        if (!Array.isArray(row) || row.length === 0) continue;
        
        const dateStr = row[colMap.date];
        if (!dateStr) continue; // skip empty rows
        
        const date = parseDate(dateStr);
        if (!date) continue; // skip invalid dates
        
        const description = String(row[colMap.desc] || "").trim();
        let withdrawal = 0;
        let deposit = 0;
        
        if (colMap.wd >= 0 && row[colMap.wd]) withdrawal = parseFloat(String(row[colMap.wd]).replace(/,/g, "")) || 0;
        if (colMap.dep >= 0 && row[colMap.dep]) deposit = parseFloat(String(row[colMap.dep]).replace(/,/g, "")) || 0;
        
        // Single amount column logic (negative = wd, pos = dep)
        if (withdrawal === 0 && deposit === 0 && colMap.amt >= 0 && row[colMap.amt]) {
          const a = parseFloat(String(row[colMap.amt]).replace(/,/g, "")) || 0;
          if (a < 0) withdrawal = Math.abs(a);
          else deposit = a;
        }

        if (withdrawal === 0 && deposit === 0) continue; // skip zero txns

        rows.push({
          date,
          description,
          refNumber: "", // can extract from desc if needed
          withdrawal,
          deposit,
          balance: 0,
        });
      }

      setPreviewRows(rows);
    } catch (e: any) {
      setError(e.message || "Failed to parse file.");
    } finally {
      setParsing(false);
    }
  }

  async function handleUpload() {
    if (!ledger || previewRows.length === 0) return;
    setUploading(true);
    setError(null);
    
    const result = await importBankStatement(ledger, previewRows);
    setUploading(false);
    
    if (result.error) {
      setError(result.error);
    } else {
      router.push(`/banking/reconcile?ledger=${encodeURIComponent(ledger)}`);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>File Upload</CardTitle>
          <CardDescription>Select a bank ledger and upload your bank statement (CSV/Excel)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">Bank Ledger</label>
            <select
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              value={ledger}
              onChange={(e) => setLedger(e.target.value)}
            >
              {bankLedgers.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          
          <div className="space-y-2">
            <label className="text-sm font-medium">Statement File (.csv, .xlsx)</label>
            <input 
              type="file" 
              accept=".csv,.xlsx,.xls"
              onChange={handleFileChange}
              className="w-full text-sm file:mr-4 file:rounded-md file:border-0 file:bg-primary file:px-4 file:py-2 file:text-sm file:font-semibold file:text-primary-foreground hover:file:bg-primary/90"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-md bg-destructive/15 p-3 text-sm text-destructive">
              <AlertCircle className="size-4" />
              <span>{error}</span>
            </div>
          )}
        </CardContent>
        <CardFooter className="bg-muted/50 py-4">
          <Button onClick={handleParse} disabled={!file || parsing || previewRows.length > 0} className="w-full sm:w-auto">
            {parsing ? <Loader2 className="mr-2 size-4 animate-spin" /> : <FileSpreadsheet className="mr-2 size-4" />}
            Parse File
          </Button>
        </CardFooter>
      </Card>

      {previewRows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Preview ({previewRows.length} transactions)</CardTitle>
            <CardDescription>Review the parsed transactions before importing.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-h-[400px] overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/90 backdrop-blur">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium text-muted-foreground">Date</th>
                    <th className="px-3 py-2 text-left font-medium text-muted-foreground">Description</th>
                    <th className="px-3 py-2 text-right font-medium text-muted-foreground">Withdrawal</th>
                    <th className="px-3 py-2 text-right font-medium text-muted-foreground">Deposit</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {previewRows.slice(0, 50).map((row, i) => (
                    <tr key={i} className="hover:bg-muted/50">
                      <td className="whitespace-nowrap px-3 py-2">{row.date}</td>
                      <td className="px-3 py-2">
                        <div className="max-w-[300px] truncate" title={row.description}>
                          {row.description}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-red-600 dark:text-red-400">
                        {row.withdrawal > 0 ? row.withdrawal.toFixed(2) : ""}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-green-600 dark:text-green-400">
                        {row.deposit > 0 ? row.deposit.toFixed(2) : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {previewRows.length > 50 && (
              <p className="mt-2 text-center text-xs text-muted-foreground">Showing first 50 rows</p>
            )}
          </CardContent>
          <CardFooter className="bg-muted/50 py-4 justify-between">
            <Button variant="ghost" onClick={() => setPreviewRows([])}>Reset</Button>
            <Button onClick={handleUpload} disabled={uploading}>
              {uploading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}
              Import {previewRows.length} rows
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  );
}
