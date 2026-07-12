import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Resolves the "Tally Import Helper" .exe download at request time.
 *
 * IMPORTANT — coexisting with the connector build in the SAME repo:
 * GitHub Releases are repo-wide, and the connector version's download button
 * uses the repo's `releases/latest`. So helper releases are published as
 * PRE-RELEASES (make_latest:false) — GitHub excludes those from `releases/latest`,
 * leaving the connector's download untouched. This route therefore does NOT use
 * `releases/latest`; it scans the releases list for the newest `helper-v*` tag
 * and serves ONLY the exact `tally-import-helper.exe` asset (never a blind
 * assets[0] fallback), so it can never hand back the wrong binary.
 *
 * Works for public and private repos (with GITHUB_TOKEN, Contents:Read).
 * Order: explicit override → newest helper-v* release asset → releases page.
 */
const REPO = process.env.HELPER_REPO || "milan-2025/tally-sync";
const ASSET = "tally-import-helper.exe";
const TAG_PREFIX = "helper-v";

interface Release {
  tag_name: string;
  prerelease: boolean;
  draft: boolean;
  created_at: string;
  assets?: { name: string; url: string; browser_download_url: string }[];
}

export async function GET() {
  const override = process.env.NEXT_PUBLIC_HELPER_DOWNLOAD_URL;
  if (override) return NextResponse.redirect(override);

  const token = process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "tally-sync",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  try {
    // List releases (newest first). Unlike releases/latest, this includes the
    // pre-release helper builds.
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/releases?per_page=30`,
      { headers, cache: "no-store" }
    );
    if (res.ok) {
      const releases = (await res.json()) as Release[];
      const helperRelease = releases
        .filter((r) => !r.draft && r.tag_name?.startsWith(TAG_PREFIX))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

      const asset = helperRelease?.assets?.find((a) => a.name === ASSET);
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

  // No helper release yet (or not reachable) — send somewhere real, not a 404.
  return NextResponse.redirect(`https://github.com/${REPO}/releases`);
}
