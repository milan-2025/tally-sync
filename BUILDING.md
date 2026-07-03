# Tally Sync — Build Guide

This guide explains **how** the system is built, the reasoning behind each piece,
and the order to build it in. Read it top-to-bottom before touching code. The
authoritative product spec lives in [`docs/tally-sync-build-spec (2).md`](docs/tally-sync-build-spec%20(2).md);
this document is the engineer's playbook for turning that spec into a working system.

---

## 1. What we're building (the 30-second version)

TallyPrime (desktop accounting software) exposes its data **only** on `localhost:9000`
on the PC where it runs. No cloud server can reach that port. So we run a tiny
**connector** program on that PC. It reads Tally over local HTTP, converts the XML to
JSON, and pushes it to a **cloud API**. The API stores it in **MongoDB**, and a
**Next.js dashboard** lets the owner view it from a phone — even when the office PC is off.

```
Tally (localhost:9000)  →  Connector  →  Cloud API (HTTPS)  →  MongoDB  →  Dashboard
        [office PC]        [office PC]        [Vercel]         [Atlas]     [any device]
```

Three deployables, one monorepo (so they share TypeScript types):

| Component  | Where it runs        | What it is                                   |
|------------|----------------------|----------------------------------------------|
| Connector  | Customer's office PC | Standalone Node.js program (NOT Next.js)     |
| Cloud API  | Vercel               | Next.js route handlers                       |
| Dashboard  | Vercel               | Next.js App Router web app                   |

---

## 2. The two hard rules (get these wrong and nothing else matters)

### Rule 1 — Tenant isolation is application-enforced
MongoDB has **no Row Level Security**. The database will happily hand org A's data to
org B if the query forgets to filter by `orgId`. Therefore:

> **Every read and write goes through `apps/web/lib/repo/*`.** Repo functions take a
> `tenantId` (orgId) as their first argument and inject it into every
> `find`/`update`/`aggregate`/`bulkWrite`. Pages and API routes **never** touch a
> Mongoose model directly. A raw model query outside the repo is a security bug.

### Rule 2 — Never trust the tenant from the request body
`orgId` is always derived **server-side** — from the Auth.js session (dashboard) or
from the hashed device token (connector). The connector may *send* a `tenantId` for
convenience, but the server re-derives it from the token and ignores the body's claim.

Everything below is designed to make these two rules the path of least resistance.

---

## 3. Tech stack & why

- **Monorepo:** npm workspaces. Lets the connector and web app import the same DTO
  types from `packages/shared` so a schema change breaks the build on both sides.
- **Connector:** Node.js + TypeScript. `axios` (HTTP to Tally + cloud), `fast-xml-parser`
  (XML→JSON), `node-cron` (scheduler), `dotenv` (config), `pino` (logs). Packaged to a
  Windows `.exe` and run as a service — but that's Phase 3.
- **Web:** Next.js (App Router, TypeScript) on Vercel.
- **Database:** MongoDB Atlas via **Mongoose** (schema validation + typed models),
  using the cached-connection singleton so Vercel's serverless functions reuse the pool.
- **Auth:** Auth.js (NextAuth) with the MongoDB adapter.
- **UI:** Tailwind CSS + **shadcn/ui** (accessible Radix primitives we own the code to),
  **Recharts** for charts, mobile-first responsive layout, PWA manifest.
- **Validation:** `zod` on every API input.

---

## 4. Repository layout

```
tally-sync/
  package.json              # npm workspaces root
  packages/
    shared/                 # shared TS types (LedgerDTO, VoucherDTO, PushPayload…)
  apps/
    connector/              # Node.js agent (runs on the office PC)
      src/
        config.ts           # loads token, tenantId, companyGuid, apiBaseUrl
        tally.ts            # builds XML, POSTs to localhost:9000, parses replies
        transform.ts        # XML → clean JSON DTOs
        sync.ts             # orchestrates one sync cycle (delta via AlterID)
        push.ts             # sends DTOs to the cloud API
        logger.ts           # pino logger
        index.ts            # entrypoint: connectivity check, then cron loop
    web/                    # Next.js (API + dashboard)
      app/
        api/ingest/route.ts            # connector → push data (dev token in P1)
        api/reports/ledgers/route.ts   # dashboard read API
        api/reports/outstandings/route.ts
        (dashboard)/                   # authed pages: overview, ledgers, outstandings
        login/
      lib/
        mongodb.ts          # cached Mongoose connection singleton
        models/             # Mongoose schemas
        repo/               # tenant-scoped data access — ALL queries go here
        auth.ts             # Auth.js config
        tenant.ts           # resolves orgId from session / device token
```

---

## 5. Data model (MongoDB collections)

Every business document carries `orgId`. The `unique` compound indexes make sync
**idempotent** — re-pushing the same record upserts instead of duplicating.

| Collection      | Key fields                                                                 | Critical index |
|-----------------|----------------------------------------------------------------------------|----------------|
| `organizations` | `name, createdAt`                                                          | —              |
| `users`         | `orgId, email, role`                                                       | `email` unique |
| `devices`       | `orgId, deviceTokenHash, label, lastSeenAt, revokedAt`                     | `deviceTokenHash` unique |
| `tallyCompanies`| `orgId, deviceId, companyGuid, companyName, isActive`                      | `{orgId, companyGuid}` unique |
| `ledgers`       | `orgId, companyGuid, tallyGuid, name, parent, closing/openingBalance, alterId` | `{orgId, companyGuid, tallyGuid}` unique |
| `vouchers`      | `orgId, companyGuid, tallyGuid, date, voucherType, number, party, amount, alterId` | `{orgId, companyGuid, tallyGuid}` unique + `{orgId, date:-1}` |
| `syncState`     | `orgId, companyGuid, entityType, lastAlterId, lastSyncedAt`               | `{orgId, companyGuid, entityType}` unique |
| `pairingCodes`  | `orgId, code, expiresAt, redeemedAt` (Phase 2)                            | `code` unique + TTL on `expiresAt` |

Ingest writes use `bulkWrite` with `updateOne` + `upsert:true` keyed on the unique index.

---

## 6. Delta sync (why the connector stays cheap)

Tally stamps every master and voucher with an incrementing **AlterID**. The connector
persists the highest AlterID it has seen per entity type in `syncState`. Each cycle it
fetches records and forwards only those with `alterId > lastAlterId`, then advances the
watermark. Vouchers are additionally bounded by a moving date window. Result: the first
sync is a full load; every sync after is tiny.

---

## 7. Pairing (Phase 2 — how a generic connector finds its org)

1. Dashboard user hits **Generate** → server creates a one-time, short-TTL `pairingCode`.
2. Connector calls **Redeem** with the code → server creates a `device`, generates a
   random **device token**, stores only its **hash**, returns `{ deviceToken, tenantId }`.
3. Every later connector request sends `Authorization: Bearer <deviceToken>`; the server
   hashes it, looks it up, and resolves `orgId` from the device — never from the body.
4. **Revoke** sets `revokedAt`, instantly killing that token without touching others.

In **Phase 1** we skip pairing: the connector uses a static dev token from `.env`, and
the API accepts that one token mapped to a seeded dev org.

---

## 8. Build order

Build and **verify each phase before starting the next.** Ship Phase 1 working; don't
attempt the whole SaaS in one pass.

### Phase 1 — Single-org MVP (no SaaS yet) ← we build this now
- [x] Monorepo + `packages/shared` types.
- [x] MongoDB Atlas + Mongoose models + cached connection + the `repo` layer with `orgId` injection.
- [x] API: `POST /api/ingest` accepting a **static dev token**, writing via `bulkWrite` upserts; read APIs for ledgers & outstandings.
- [x] Dashboard: Auth.js login + overview + ledgers list (search, drill-down) + outstandings, scoped to the dev org through the repo. Mobile-responsive, shadcn UI, PWA manifest.
- [x] Connector: connect to `localhost:9000`, list companies, pull ledgers + vouchers, transform to DTOs, delta sync via AlterID, push, log clearly. Config from local `.env`; hardcoded dev tenant.
- **Acceptance:** enter data in Tally → run the connector → see it in the dashboard within one sync cycle. (When no real Tally is present, a `--mock` mode feeds sample data through the same pipeline.)

### Phase 2 — Multi-tenant + pairing ← complete
- [x] Pairing endpoints (`/api/pairing/generate` + `/api/pairing/redeem`), `pairingCodes` collection with a TTL index, rate-limited redeem.
- [x] Company-selection (`/api/companies` report + `/api/companies/select`) and device management (`/api/devices`, `/api/devices/revoke`).
- [x] Dashboard **Connectors** settings page: generate code, see device status/last-seen, revoke, pick company.
- [x] **Signup** (`/api/auth/signup`) so new orgs can self-serve.
- [x] Connector: pairing flow on first run (`--pair <code>`), token persisted to `.connector-config.json`, re-pair on `401`.
- [x] Isolation enforced via the repo; `npm run test:isolation -w apps/web` proves org A can't read org B (9 checks).

### Phase 3 — Packaging & distribution ← complete
- [x] Package the connector to a self-contained Windows `.exe`. **Note:** the spec
  suggested `pkg`, but `@yao-pkg/pkg` requires downloading a prebuilt Node base or
  a full C++ toolchain to compile from source. We use Node's built-in **Single
  Executable Applications (SEA)** instead — it reuses the local Node runtime, so
  the build works offline with no compiler. Pipeline: esbuild bundle → SEA blob →
  copy `node.exe` → inject with `postject`. (`npm run build:exe -w apps/connector`.)
- [x] Installer via **Inno Setup** ([apps/connector/installer/tally-sync.iss](apps/connector/installer/tally-sync.iss)):
  installs the exe, runs `--setup`, and registers an auto-starting Windows service.
- [x] Service management: `node-windows` for the Node-bundle path (`--install-service`);
  `sc.exe` for the exe path (via the installer).
- [x] Interactive `--setup`: prompts for pairing code, tests Tally connectivity,
  lists companies, lets the user choose (also scriptable via `--setup --pair <code>`).
- [x] **Download for Windows** button on the dashboard Connectors page
  (`NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL`).

### Later (optional)
Built-in reports (Balance Sheet, P&L) parsing, write-back to Tally, React Native app on
the same API, multi-company per org, billing.

---

## 9. Environment variables

**Web** (`apps/web/.env.local`):
```
MONGODB_URI=            # Atlas connection string (server only)
AUTH_SECRET=            # Auth.js session secret
NEXT_PUBLIC_APP_URL=    # e.g. http://localhost:3000
INGEST_DEV_TOKEN=       # Phase 1 static connector token
DEV_ORG_NAME=           # name of the seeded dev org
DEV_USER_EMAIL=         # dev login
DEV_USER_PASSWORD=      # dev login
```

**Connector** (`apps/connector/.env`):
```
API_BASE_URL=           # http://localhost:3000 in dev
DEVICE_TOKEN=           # must match INGEST_DEV_TOKEN in Phase 1
TENANT_ID=              # convenience only; server re-derives it
COMPANY_GUID=           # which Tally company to sync (or auto-pick first)
TALLY_URL=              # http://localhost:9000
SYNC_CRON=              # e.g. "*/2 * * * *"
```

Never commit real values. Each app ships a `.env.example`.

---

## 10. How to run Phase 1 locally

```bash
# 1. install everything (from repo root)
npm install

# 2. seed the dev org + user (writes to Atlas)
npm run seed -w apps/web

# 3. start the web app + API
npm run dev -w apps/web        # http://localhost:3000

# 4. run the connector against Tally (or mock data)
npm run dev -w apps/connector             # needs Tally on :9000
npm run dev -w apps/connector -- --mock   # no Tally required; feeds sample data
```

Log in with `DEV_USER_EMAIL` / `DEV_USER_PASSWORD`, and the synced data appears on the
overview, ledgers, and outstandings pages.

---

## 11. Gotchas (learned from the spec)

- Tally must be **running with a company loaded**, HTTP server enabled
  (`F1 → Settings → Advanced Configuration → HTTP server`, port 9000). On `ECONNREFUSED`
  the connector logs a clear "enable this in Tally" message — it never crashes silently.
- Identify Tally companies by **GUID**, never name (renames must not break the mapping).
- ODBC is deprecated in TallyPrime 4.0+ — use XML/HTTP only.
- Tally replies UTF-8 by default; request UTF-16 if you need the ₹ symbol.
- **Never** expose port 9000 to the internet; the connector makes outbound calls only.
- Store only the **hash** of a device token, never the raw token.
- Some TDL for AlterID-filtered fetches may need tuning against a real Tally instance;
  the connector filters client-side as a fallback.
