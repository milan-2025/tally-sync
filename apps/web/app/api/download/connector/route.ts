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
 * Order: explicit override → release asset (via token if private) → GitHub's
 * direct "latest" link if the API call fails (expired token, rate limit) →
 * releases page only when there is no such release/asset.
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

  let missing = false;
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
      missing = true;
    } else {
      missing = res.status === 404;
      console.error(
        `Connector download: GitHub API returned ${res.status}` +
          (res.status === 401 ? " (GITHUB_TOKEN is invalid or expired)" : "")
      );
    }
  } catch (err) {
    console.error("Connector download: GitHub API unreachable", err);
  }

  // The API being unusable doesn't mean the file is: this link needs no API call
  // or token, so a public repo's download keeps working.
  if (!missing) {
    return NextResponse.redirect(
      `https://github.com/${REPO}/releases/latest/download/${ASSET}`
    );
  }

  // No release yet — send somewhere real, not a 404.
  return NextResponse.redirect(`https://github.com/${REPO}/releases`);
}
