/**
 * Builds a standalone Windows .exe for the connector using Node.js Single
 * Executable Applications (SEA). Unlike `pkg`, SEA reuses the *local* Node
 * binary — no download, no C++ toolchain — so it works offline.
 *
 * Pipeline:  esbuild bundle → SEA blob → copy node.exe → inject blob (postject).
 *
 * Run:  npm run build:exe -w apps/connector
 * Output:  apps/connector/release/tally-sync-connector.exe
 */
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
const isWin = process.platform === "win32";
const exeName = isWin ? "tally-sync-connector.exe" : "tally-sync-connector";
const exePath = resolve("release", exeName);
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

mkdirSync("release", { recursive: true });

console.log("1/4  Bundling with esbuild…");
// Bake CONNECTOR_PACKAGED=1 into the binary so the logger uses plain pino
// (no pino-pretty worker thread, which can't be loaded inside a SEA binary).
// Bake CONNECTOR_API_URL (the deployed dashboard URL) as the default API base,
// so the installer never has to ask the user for it.
const apiUrl = (process.env.CONNECTOR_API_URL || "").replace(/\/+$/, "");
if (apiUrl) console.log(`     Baking API URL: ${apiUrl}`);
else console.log("     No CONNECTOR_API_URL set — binary defaults to localhost.");

// Version stamp: the release tag (set by CI) or the package.json version.
const pkgVersion = JSON.parse(readFileSync("package.json", "utf8")).version;
const version = (process.env.CONNECTOR_VERSION || pkgVersion).replace(/^v/, "");
console.log(`     Baking version: ${version}`);

run(
  "npx --yes esbuild src/index.ts --bundle --platform=node --format=cjs " +
    "--target=node20 --outfile=dist/connector.cjs " +
    "--external:node-windows --external:pino-pretty " +
    `--define:process.env.CONNECTOR_PACKAGED="'1'" ` +
    `--define:process.env.CONNECTOR_VERSION="'${version}'" ` +
    `--define:process.env.API_BASE_URL="'${apiUrl}'"`
);
if (!existsSync("dist/connector.cjs")) throw new Error("bundle missing");

console.log("2/4  Generating SEA blob…");
run("node --experimental-sea-config sea-config.json");

console.log("3/4  Copying the Node runtime…");
copyFileSync(process.execPath, exePath);

console.log("4/4  Injecting the app into the binary (postject)…");
const macFlags = process.platform === "darwin" ? "--macho-segment-name NODE_SEA" : "";
run(
  `npx --yes postject "${exePath}" NODE_SEA_BLOB dist/sea-prep.blob ` +
    `--sentinel-fuse ${FUSE} ${macFlags}`.trim()
);

console.log(`\n✅ Built ${exePath}`);
console.log("   Test it:   ./release/tally-sync-connector.exe --setup --mock");
