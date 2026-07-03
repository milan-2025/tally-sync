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

## Build the installer

[installer/tally-sync.iss](installer/tally-sync.iss) is an
[Inno Setup](https://jrsoftware.org/isinfo.php) script. After `build:exe`:

```bash
iscc installer\tally-sync.iss      # → release/TallySyncConnectorSetup.exe
```

The installer drops the exe in Program Files, runs `--setup` (pairing code +
company choice), then registers it as an **auto-starting Windows service** via
the built-in `sc.exe`. Uninstall stops and deletes the service.

Host the resulting `TallySyncConnectorSetup.exe` and point
`NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL` at it to enable the dashboard's
**Download for Windows** button.

## Running as a service (Node-bundle alternative)

If you distribute the CJS bundle instead of the exe (i.e. Node is installed on
the PC), `--install-service` uses [node-windows](https://github.com/coreybutler/node-windows)
to register `dist/connector.cjs` as a service (needs Administrator). The exe
distribution uses `sc.exe` via the installer instead.
