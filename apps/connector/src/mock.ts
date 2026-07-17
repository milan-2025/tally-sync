import type {
  CompanyDTO,
  GroupDTO,
  LedgerDTO,
  VoucherDTO,
  WriteLedgerPayload,
  WriteVoucherPayload,
} from "@tally-sync/shared";
import type { ImportResult } from "./tally.js";

/**
 * A drop-in stand-in for TallyClient used with `--mock`. It lets us verify the
 * whole pipeline (transform → delta → push → dashboard) end-to-end without a
 * real TallyPrime install. Balances/alterIds are stable so re-runs upsert.
 */
export class MockTallyClient {
  async ping(): Promise<boolean> {
    return true;
  }

  async listCompanies(): Promise<CompanyDTO[]> {
    return [
      {
        guid: "00000000-0000-0000-0000-mockcompany01",
        name: "Acme Traders (Mock)",
        startingFrom: "20240401",
      },
    ];
  }

  async listGroups(): Promise<GroupDTO[]> {
    return [
      grp("Cash-in-Hand", "Current Assets", false, true, 1),
      grp("Bank Accounts", "Current Assets", false, true, 2),
      grp("Sundry Debtors", "Current Assets", false, true, 3),
      grp("Sundry Creditors", "Current Liabilities", false, false, 4),
      grp("Sales Accounts", "Primary", true, false, 5),
      grp("Purchase Accounts", "Primary", true, true, 6),
      grp("Duties & Taxes", "Current Liabilities", false, false, 7),
    ];
  }

  async listLedgers(): Promise<LedgerDTO[]> {
    return [
      led("Cash", "Cash-in-Hand", 152300, 100000, 101),
      led("HDFC Bank", "Bank Accounts", 843120.5, 500000, 102),
      led("ICICI Bank", "Bank Accounts", 221000, 200000, 103),
      led("Reliance Retail", "Sundry Debtors", 245000, 0, 110),
      led("Tata Steel Ltd", "Sundry Debtors", 132500, 0, 111),
      led("Global Exports", "Sundry Debtors", 89750, 0, 112),
      led("Sharma & Sons", "Sundry Debtors", 41200, 0, 113),
      led("Kirloskar Supplies", "Sundry Creditors", -178000, 0, 120),
      led("Bharat Packaging", "Sundry Creditors", -96400, 0, 121),
      led("Metro Logistics", "Sundry Creditors", -54300, 0, 122),
      led("Sales Account", "Sales Accounts", -1250000, 0, 130),
      led("Purchase Account", "Purchase Accounts", 870000, 0, 131),
      led("GST Payable", "Duties & Taxes", -84200, 0, 140),
    ];
  }

  async importVoucher(
    _companyName: string,
    _payload: WriteVoucherPayload,
    _action?: "Create" | "Alter"
  ): Promise<ImportResult> {
    // No real Tally in mock mode — pretend the create succeeded.
    return { ok: true, created: 1, altered: 0, lastVchId: `mock-${Date.now()}` };
  }

  async importLedger(
    _companyName: string,
    _payload: WriteLedgerPayload
  ): Promise<ImportResult> {
    return { ok: true, created: 1, altered: 0 };
  }

  /** Mock: the Day Book path returns the same vouchers as the collection path. */
  listVouchersByDate(
    companyName: string,
    fromDate: string,
    toDate: string
  ): Promise<VoucherDTO[]> {
    return this.listVouchers(companyName, fromDate, toDate, 0);
  }

  async listVoucherIndex(
    companyName: string
  ): Promise<{ guid: string; alterId: number; date: string }[]> {
    const vs = await this.listVouchers(companyName, "", "", 0);
    return vs
      .map((v) => ({ guid: v.tallyGuid, alterId: v.alterId || 0, date: v.date }))
      .sort((a, b) => a.alterId - b.alterId);
  }

  async listVouchersByAlterIdRange(
    companyName: string,
    lo: number,
    hi: number
  ): Promise<VoucherDTO[]> {
    const vs = await this.listVouchers(companyName, "", "", 0);
    return vs.filter((v) => (v.alterId || 0) > lo && (v.alterId || 0) <= hi);
  }

  async listVouchers(
    _companyName: string,
    _fromDate: string,
    _toDate: string,
    _alterId: number
  ): Promise<VoucherDTO[]> {
    return [
      vch("Sales", "S/001", "Reliance Retail", 118000, "2024-06-02", 201),
      vch("Sales", "S/002", "Tata Steel Ltd", 76500, "2024-06-05", 202),
      vch("Receipt", "R/014", "Reliance Retail", 50000, "2024-06-10", 203),
      vch("Purchase", "P/031", "Kirloskar Supplies", 98000, "2024-06-11", 204),
      vch("Payment", "PAY/022", "Bharat Packaging", 40000, "2024-06-14", 205),
      vch("Sales", "S/003", "Global Exports", 89750, "2024-06-18", 206),
      vch("Receipt", "R/015", "Sharma & Sons", 22000, "2024-06-21", 207),
    ];
  }
}

function led(
  name: string,
  parent: string,
  closing: number,
  opening: number,
  alterId: number
): LedgerDTO {
  return {
    tallyGuid: `mock-led-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    parent,
    closingBalance: closing,
    openingBalance: opening,
    alterId,
  };
}

function vch(
  voucherType: string,
  voucherNumber: string,
  partyName: string,
  amount: number,
  date: string,
  alterId: number
): VoucherDTO {
  return {
    tallyGuid: `mock-vch-${voucherNumber.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    date,
    voucherType,
    voucherNumber,
    partyName,
    amount,
    narration: `${voucherType} to ${partyName}`,
    alterId,
    entries: [
      { ledgerName: partyName, amount },
      { ledgerName: "Cash", amount: -amount },
    ],
  };
}

function grp(
  name: string,
  parent: string,
  isRevenue: boolean,
  isDeemedPositive: boolean,
  alterId: number
): GroupDTO {
  return {
    tallyGuid: `mock-grp-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    parent,
    isRevenue,
    isDeemedPositive,
    alterId,
  };
}
