import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/tenant";
import { getActiveCompany } from "@/lib/repo/companies";
import { parseTallyExport } from "@/lib/tally-import/parse";
import { importTallyData, importWarnings } from "@/lib/repo/tally-import";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z.object({
  action: z.enum(["preview", "commit"]),
  xmls: z.array(z.string()).min(1).max(10),
  withHistory: z.boolean().default(false),
  /** Set by the Import Helper (Connect to Tally) — the source Tally company. */
  tallyCompany: z.string().optional(),
});

/** Parse (preview) or import (commit) Tally XML export files into the active book. */
export async function POST(req: Request) {
  const gate = await requireCapability("manage");
  if (gate.error) return gate.error;
  const { tenant } = gate;

  const active = await getActiveCompany(tenant.orgId);
  if (!active) {
    return NextResponse.json(
      { error: "Create or select a company to import into first." },
      { status: 400 }
    );
  }

  const parsedBody = schema.safeParse(await req.json().catch(() => null));
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: parsedBody.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }
  const { action, xmls, withHistory, tallyCompany } = parsedBody.data;

  let data;
  try {
    data = parseTallyExport(xmls);
  } catch {
    return NextResponse.json(
      { error: "Could not parse the file(s) as Tally XML." },
      { status: 400 }
    );
  }

  const counts = {
    groups: data.groups.length,
    ledgers: data.ledgers.length,
    vouchers: data.vouchers.length,
  };

  if (action === "preview") {
    return NextResponse.json({
      ok: true,
      counts,
      warnings: importWarnings(data),
      company: active.companyName,
    });
  }

  const result = await importTallyData(tenant.orgId, active.companyGuid, data, {
    withHistory,
  });
  await writeAudit(
    tenant,
    "tally.import",
    `Imported ${result.ledgers} ledgers, ${result.groups} groups, ${result.vouchers} vouchers into ${active.companyName}` +
      (tallyCompany ? ` (from Tally company "${tallyCompany}")` : "")
  );
  return NextResponse.json({ ok: true, result });
}
