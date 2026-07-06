import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Resolves the connector installer download at request time, so the button
 * never lands on a raw GitHub 404 before a release is published.
 *
 * Works for BOTH public and private repos:
 *  - Public repo: redirects to the asset's public download URL.
 *  - Private repo: with GITHUB_TOKEN set (a fine-grained PAT with Contents:Read),
 *    it asks GitHub for a short-lived signed URL and redirects the user there —
 *    so an anonymous colleague can still download without repo access, and the
 *    token never leaves the server.
 *
 * Order: explicit override → release asset (via token if private) → releases page.
 */
const REPO = process.env.CONNECTOR_REPO || "milan-2025/tally-sync";
const INSTALLER = "TallySyncConnectorSetup.exe";
const RAW_EXE = "tally-sync-connector.exe";

export async function GET(req: Request) {
  // ?file=exe serves the raw console exe (for --diagnose / --once); default is
  // the installer.
  const wantRaw = new URL(req.url).searchParams.get("file") === "exe";
  const ASSET = wantRaw ? RAW_EXE : INSTALLER;

  const override = process.env.NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL;
  if (override && !wantRaw) return NextResponse.redirect(override);

  const token = process.env.GITHUB_TOKEN;
  const baseHeaders: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "tally-sync",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      { headers: baseHeaders, cache: "no-store" }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        assets?: { name: string; url: string; browser_download_url: string }[];
      };
      const asset =
        data.assets?.find((a) => a.name === ASSET) ?? data.assets?.[0];

      if (asset) {
        // Private repo: exchange the asset API URL for a short-lived signed URL.
        if (token) {
          const signed = await fetch(asset.url, {
            headers: {
              Accept: "application/octet-stream",
              Authorization: `Bearer ${token}`,
              "User-Agent": "tally-sync",
            },
            redirect: "manual",
            cache: "no-store",
          });
          const location = signed.headers.get("location");
          if (location) return NextResponse.redirect(location);
        }
        // Public repo: the browser download URL works directly.
        if (asset.browser_download_url) {
          return NextResponse.redirect(asset.browser_download_url);
        }
      }
    }
  } catch {
    /* fall through */
  }

  // No release yet (or not reachable) — send somewhere real, not a 404.
  return NextResponse.redirect(`https://github.com/${REPO}/releases`);
}
