# Tally Sync

View your **TallyPrime** accounting data (ledgers, balances, outstandings,
vouchers) on any device — even when the office PC running Tally is switched off.

A small **connector** runs on the Tally PC, reads data over `localhost:9000`,
and pushes it to a cloud **API + dashboard** (Next.js + MongoDB). See
[BUILDING.md](BUILDING.md) for the architecture and phased build plan, and
[DEPLOYMENT.md](DEPLOYMENT.md) to put it live on Vercel.

> **Status: Phases 1–3 complete** — single-org MVP, multi-tenant signup +
> pairing + device management, **and** a self-contained Windows connector `.exe`
> (Node SEA), an Inno Setup installer that registers it as an auto-starting
> service, and a dashboard download button. See [BUILDING.md](BUILDING.md).

## Monorepo layout

```
packages/shared     shared TS DTOs (used by both apps)
apps/web            Next.js dashboard + API + repo layer (Vercel)
apps/connector      Node.js agent that runs on the Tally PC
```

## Quick start (local)

```bash
npm install                       # from repo root

# 1. configure — copy examples and fill in real values
cp apps/web/.env.example apps/web/.env.local          # already provisioned here
cp apps/connector/.env.example apps/connector/.env    # already provisioned here

# 2. seed the dev org + login user (writes to MongoDB Atlas)
npm run seed -w apps/web

# 3. start the dashboard + API
npm run dev -w apps/web           # http://localhost:3000

# 4. pair the connector (Phase 2): Dashboard → Connectors → Generate code, then
npm run dev -w apps/connector -- --pair TALLY-XXXX-XXX --mock   # stores token
npm run dev -w apps/connector -- --mock                         # reuses stored token

#   (Phase 1 fallback: set DEVICE_TOKEN=INGEST_DEV_TOKEN in the connector .env
#    and run `npm run seed -w apps/web` to register that static token.)
```

Then open http://localhost:3000. **Sign up** to create a new organization, or log
in with the seeded dev credentials (`owner@dev.local` / `password123`). The synced
ledgers, balances and outstandings appear on the dashboard.

### Connector flags
- `--pair <code>` — redeem a pairing code and store the device token.
- `--mock` — feed built-in sample data through the full pipeline (no Tally).
- `--once` — run a single sync cycle and exit (otherwise runs on `SYNC_CRON`).

### Multi-tenant (Phase 2)
- **Signup** creates an org + owner; every query is scoped to that org via the repo.
- **Connectors** page: generate one-time pairing codes, pick which company to sync,
  see device last-seen, and revoke a device (its token stops working immediately).
- Prove isolation: `npm run test:isolation -w apps/web` (org A cannot read org B).

### Packaging (Phase 3)
- Build the Windows binary (offline, no compiler — uses Node SEA):
  `npm run build:exe -w apps/connector` → `apps/connector/release/tally-sync-connector.exe`.
- Build the installer (Inno Setup): `iscc installer\tally-sync.iss` — installs the
  exe, runs setup, and registers an auto-starting service.
- Set `NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL` to host the installer behind the
  dashboard's **Download for Windows** button.
- Details: [apps/connector/README.md](apps/connector/README.md).

## How it works (Phase 1)

1. The connector lists the loaded Tally company, pulls **ledgers** and
   **vouchers**, and transforms the XML into clean DTOs.
2. It forwards only records whose Tally **AlterID** exceeds the last-seen
   watermark (delta sync — the first run is a full load, later runs are tiny).
3. It POSTs batches to `/api/ingest` with a Bearer **device token**. The server
   derives the org from the token (never the request body) and `bulkWrite`-upserts.
4. The dashboard reads everything through the tenant-scoped **repo layer**
   (`apps/web/lib/repo/*`), which injects `orgId` into every query.

## Security model

- Tenant isolation is **application-enforced** — every query goes through the
  repo with an `orgId`; pages/routes never touch a model directly.
- `orgId` is always derived server-side (session or hashed device token).
- Only a **hash** of the device token is stored.
- The connector makes **outbound HTTPS only**; port 9000 is never exposed.

## Verified

- `npm run build -w apps/web` — clean production build (all routes + middleware).
- Connector `--mock` end-to-end: 13 ledgers + 7 vouchers upserted; a second run
  pushes 0 (delta sync working).
- Overview/outstandings KPIs computed correctly from synced data.
- `/api/ingest` and `/api/reports/*` reject unauthenticated requests (401).
- **Pairing flow (real HTTP):** `--pair <code>` redeems, stores the token, reports
  companies, and syncs to the new org; re-run reuses the stored token.
- **Revocation:** a revoked device gets 401, clears its token, and demands re-pair.
- **Isolation:** `npm run test:isolation -w apps/web` — 9/9 checks pass.
- **Packaging:** `npm run build:exe` produces a working 89 MB self-contained
  `.exe`; verified it pairs (`--setup --pair`), stores config, and syncs 13
  ledgers + 7 vouchers — offline, no compiler.
