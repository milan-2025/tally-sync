/**
 * Builds a standalone Windows .exe for the Tally Import Helper using Node.js
 * Single Executable Applications (SEA). Unlike `pkg`, SEA reuses the *local*
 * Node binary — no download, no C++ toolchain — so it works offline.
 *
 * Pipeline:  esbuild bundle → SEA blob → copy node.exe → inject blob (postject).
 *
 * Run:     npm run build:exe -w apps/import-helper
 * Output:  apps/import-helper/release/tally-import-helper.exe
 *
 * The deployed app URL is baked in as APP_ORIGIN so the helper's CORS allow-list
 * accepts calls from the real dashboard (set APP_ORIGIN in CI before building).
 */
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
const isWin = process.platform === "win32";
const exeName = isWin ? "tally-import-helper.exe" : "tally-import-helper";
const exePath = resolve("release", exeName);
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

mkdirSync("release", { recursive: true });

console.log("1/4  Bundling with esbuild…");
const appOrigin = (process.env.APP_ORIGIN || "").replace(/\/+$/, "");
if (appOrigin) console.log(`     Baking app origin: ${appOrigin}`);
else console.log("     No APP_ORIGIN set — helper only trusts localhost dev origins.");

const pkgVersion = JSON.parse(readFileSync("package.json", "utf8")).version;
const version = (process.env.HELPER_VERSION || pkgVersion).replace(/^v/, "");
console.log(`     Baking version: ${version}`);

run(
  "npx --yes esbuild src/index.ts --bundle --platform=node --format=cjs " +
    "--target=node20 --outfile=dist/import-helper.cjs " +
    `--define:process.env.APP_ORIGIN="'${appOrigin}'" ` +
    `--define:process.env.HELPER_VERSION="'${version}'"`
);
if (!existsSync("dist/import-helper.cjs")) throw new Error("bundle missing");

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
console.log("   Test it:   ./release/tally-import-helper.exe --status");
