import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The shared package is TS source consumed directly; let Next transpile it.
  transpilePackages: ["@tally-sync/shared"],
  serverExternalPackages: ["mongoose"],
};

export default nextConfig;
