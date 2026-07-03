# Tally Sync — Connector

The agent that runs on the office PC where **TallyPrime** is installed. It reads
Tally over `localhost:9000`, transforms the XML to JSON, and pushes it to the
cloud API. Outbound HTTPS only — port 9000 is never exposed.

## Run in development

```bash
npm install                                   # from repo root
# pair once (get a code from Dashboard → Connectors), then run:
npm run dev -w apps/connector -- --pair TALLY-XXXX-XXX
npm run dev -w apps/connector                 # reuses the stored token
npm run dev -w apps/connector -- --mock       # sample data, no Tally needed
```

Flags: `--pair <code>` (redeem + store token), `--mock`, `--once`,
`--setup` (interactive wizard), `--install-service` / `--uninstall-service`.

Local files (git-ignored): `.connector-config.json` (device token + chosen
company), `.sync-state.json` (delta AlterID watermarks).

## Phase 3 — package as a Windows .exe

The connector ships as a **self-contained Windows binary** using Node.js
[Single Executable Applications (SEA)](https://nodejs.org/api/single-executable-applications.html).
Unlike `pkg`, SEA reuses the local Node runtime, so the build needs **no C++
toolchain and no network** — just an installed Node 20+.

```bash
npm run build:exe -w apps/connector
# → apps/connector/release/tally-sync-connector.exe
```

Pipeline (see [scripts/build-exe.mjs](scripts/build-exe.mjs)):
1. **esbuild** bundles `src/index.ts` → one CJS file (`CONNECTOR_PACKAGED=1`
   baked in so the logger avoids the pino-pretty worker thread).
2. `node --experimental-sea-config` produces the SEA blob.
3. A copy of `node.exe` is made and the blob injected with **postject**.

Test the binary:
```bash
./release/tally-sync-connector.exe --setup --pair TALLY-XXXX-XXX --mock
./release/tally-sync-connector.exe --mock --once
```

> The "signature seems corrupted" warning from postject is expected for an
> unsigned binary. Code-sign the exe before distribution.

## The end-user experience (download → double-click → paste code)

The connector ships as a friendly installer so a non-technical colleague never
touches a terminal:

1. They click **Download for Windows** in the dashboard (Connectors page).
2. They run `TallySyncConnectorSetup.exe`. The wizard shows **one field** — paste
   the pairing code — and clicks through to Finish.
3. Behind the scenes the installer copies the exe, pairs + configures it (the
   cloud URL is **baked into the binary**, so nothing to type), and registers a
   **Windows scheduled task** that runs it at every boot as SYSTEM.

Config + state live in a fixed location, `%ProgramData%\TallySync\`, so the
installer's setup step and the background task read the same files.

> Why a scheduled task, not a Windows service? A plain executable isn't
> service-control-aware, so `sc create` would report it as "not responding". A
> boot-triggered scheduled task runs the exe reliably with no wrapper binary.
> (`--install-service`/node-windows is still available if you distribute the raw
> `dist/connector.cjs` on a machine that has Node installed.)

## Building & publishing the installer (automated)

Pushing a `v*` tag triggers
[.github/workflows/release-connector.yml](../../.github/workflows/release-connector.yml),
which on a Windows runner: `npm ci` → `build:exe` (baking in
`vars.CONNECTOR_API_URL`) → installs Inno Setup → compiles the installer →
publishes it to a **GitHub Release**. No local Inno Setup needed.

```bash
git tag v0.1.0 && git push origin v0.1.0
```

The dashboard's download button defaults to the latest release asset, so a new
tag = a new downloadable installer.

To build locally instead (needs [Inno Setup 6](https://jrsoftware.org/isinfo.php)):
```bash
CONNECTOR_API_URL=https://your-app.vercel.app npm run build:exe -w apps/connector
iscc installer\tally-sync.iss     # → release/TallySyncConnectorSetup.exe
```
