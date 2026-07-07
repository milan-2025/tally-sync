import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { TallyGroup } from "@/lib/models";

/**
 * Classifies Tally ledgers by the nature of their group, walking the synced
 * group hierarchy — so a custom sub-group (e.g. "HDFC" under "Bank Accounts")
 * is classified correctly, not just direct children of primary groups.
 */

function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export type Nature =
  | "cash"
  | "bank"
  | "receivable"
  | "payable"
  | "income"
  | "expense"
  | "asset"
  | "liability"
  | "other";

interface GroupInfo {
  name: string;
  parent: string;
  isRevenue: boolean;
  isDeemedPositive: boolean;
}

// Root-ancestor group names that define the specific balance KPIs.
const CASH_ROOTS = ["cash-in-hand"];
const BANK_ROOTS = ["bank accounts", "bank od a/c", "bank occ a/c"];
const RECEIVABLE_ROOTS = ["sundry debtors"];
const PAYABLE_ROOTS = ["sundry creditors"];

// A group is a primary/root when its parent is empty or Tally's "Primary" marker
// (which carries a control-char prefix, so match loosely).
function isPrimaryParent(parent: string): boolean {
  const p = parent.trim().toLowerCase();
  return p === "" || p.includes("primary");
}

export interface GroupClassifier {
  /** Nature of the ledger whose direct parent group is `groupName`. */
  natureOf(groupName: string): Nature;
}

export async function loadGroupClassifier(
  tenantId: string,
  companyGuid: string
): Promise<GroupClassifier> {
  await connectToDatabase();
  const docs = await TallyGroup.find({ orgId: oid(tenantId), companyGuid })
    .select("name parent isRevenue isDeemedPositive")
    .lean();

  const byName = new Map<string, GroupInfo>();
  for (const d of docs) {
    byName.set(d.name.trim().toLowerCase(), {
      name: d.name,
      parent: d.parent,
      isRevenue: d.isRevenue,
      isDeemedPositive: d.isDeemedPositive,
    });
  }

  // Ancestor group names (lowercased), from the group itself up to its root.
  function ancestry(groupName: string): string[] {
    const chain: string[] = [];
    let cur = byName.get(groupName.trim().toLowerCase());
    let guard = 0;
    while (cur && guard++ < 50) {
      chain.push(cur.name.trim().toLowerCase());
      if (isPrimaryParent(cur.parent)) break;
      cur = byName.get(cur.parent.trim().toLowerCase());
    }
    return chain;
  }

  function natureOf(groupName: string): Nature {
    const chain = ancestry(groupName);
    const has = (roots: string[]) => chain.some((c) => roots.includes(c));
    if (has(CASH_ROOTS)) return "cash";
    if (has(BANK_ROOTS)) return "bank";
    if (has(RECEIVABLE_ROOTS)) return "receivable";
    if (has(PAYABLE_ROOTS)) return "payable";
    const g = byName.get(groupName.trim().toLowerCase());
    if (g) {
      if (g.isRevenue) return g.isDeemedPositive ? "expense" : "income";
      return g.isDeemedPositive ? "asset" : "liability";
    }
    return "other";
  }

  return { natureOf };
}

/** Group names + which are nominal (P&L) — for the masters form. */
export async function listGroupInfo(
  tenantId: string,
  companyGuid: string
): Promise<{ names: string[]; nominal: string[] }> {
  await connectToDatabase();
  const docs = await TallyGroup.find({ orgId: oid(tenantId), companyGuid })
    .select("name isRevenue")
    .sort({ name: 1 })
    .lean();
  return {
    names: docs.map((d) => d.name),
    nominal: docs.filter((d) => d.isRevenue).map((d) => d.name),
  };
}
