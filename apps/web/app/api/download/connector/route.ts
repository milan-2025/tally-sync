import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Resolves the connector installer download at request time, so the button
 * never lands on a raw GitHub 404 before a release is published.
 *
 * Order: explicit override → latest GitHub Release asset → the releases page.
 */
const REPO = process.env.CONNECTOR_REPO || "milan-2025/tally-sync";
const ASSET = "TallySyncConnectorSetup.exe";

export async function GET() {
  const override = process.env.NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL;
  if (override) return NextResponse.redirect(override);

  try {
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      {
        headers: { Accept: "application/vnd.github+json" },
        // Cache for 5 min so we don't hit GitHub's unauthenticated rate limit.
        next: { revalidate: 300 },
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        assets?: { name: string; browser_download_url: string }[];
      };
      const asset =
        data.assets?.find((a) => a.name === ASSET) ?? data.assets?.[0];
      if (asset?.browser_download_url) {
        return NextResponse.redirect(asset.browser_download_url);
      }
    }
  } catch {
    /* fall through to the releases page */
  }

  // No release published yet — send them somewhere real, not a 404.
  return NextResponse.redirect(`https://github.com/${REPO}/releases`);
}
