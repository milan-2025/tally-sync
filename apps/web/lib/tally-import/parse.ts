import { XMLParser } from "fast-xml-parser";
import type { GroupDTO, LedgerDTO, VoucherDTO } from "@tally-sync/shared";
import {
  extractRows,
  transformGroups,
  transformLedgers,
  transformVouchers,
} from "./transform";

/** Same parser options as the connector (attributes kept, values trimmed). */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
});

export interface ParsedTallyExport {
  groups: GroupDTO[];
  ledgers: LedgerDTO[];
  vouchers: VoucherDTO[];
}

/**
 * Parse one or more Tally XML export files (Masters and/or Day Book) into DTOs.
 * Multiple files are merged; groups/ledgers dedupe by name, vouchers by GUID.
 */
export function parseTallyExport(xmls: string[]): ParsedTallyExport {
  const groups = new Map<string, GroupDTO>();
  const ledgers = new Map<string, LedgerDTO>();
  const vouchers = new Map<string, VoucherDTO>();

  for (const xml of xmls) {
    if (!xml || !xml.trim()) continue;
    const parsed = parser.parse(xml);
    for (const g of transformGroups(extractRows(parsed, "GROUP"))) {
      groups.set(g.name.trim().toLowerCase(), g);
    }
    for (const l of transformLedgers(extractRows(parsed, "LEDGER"))) {
      ledgers.set(l.name.trim().toLowerCase(), l);
    }
    for (const v of transformVouchers(extractRows(parsed, "VOUCHER"))) {
      vouchers.set(v.tallyGuid, v);
    }
  }

  return {
    groups: Array.from(groups.values()),
    ledgers: Array.from(ledgers.values()),
    vouchers: Array.from(vouchers.values()),
  };
}
