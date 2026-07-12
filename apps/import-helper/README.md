# Tally Import Helper

A tiny, one-shot local bridge for the **Import Company Data** flow. It runs on the
computer where TallyPrime is open, reads the currently-active company's masters +
day book, and serves them over loopback to the (authenticated) web app, which
drives the confirmation and import.

It is **not** a connector: no pairing, no background service, no write-back, no
sync loop. Run it, import, close it.

## How it works

```
Browser (logged in)  ──►  http://127.0.0.1:9099  ──►  TallyPrime :9000 (current company)
   GET /status  → { reachable, tallyCompany }
   GET /pull    → { tallyCompany, xmls: [groups, ledgers, vouchers], remote }
```

The web app compares the detected Tally company against the platform's active
company, warns loudly on a mismatch, and imports only on explicit confirmation.
The raw XML is parsed by the web app's existing `parseTallyExport`.

## Remote (Tally.NET) companies

If the open company is accessed over Tally.NET remote access, Tally serves masters
but not the day book. The helper detects this (`remote: true`) and the app imports
**accounts + opening balances only** (a cutover snapshot). To import transaction
history too, run the helper on the machine where the company's data physically
lives.

## Develop

```bash
npm run dev     -w apps/import-helper        # start the bridge server
npm run status  -w apps/import-helper        # print detected active company
npm run pull    -w apps/import-helper        # pull + dump XML to ./import-helper-dump
npm run build:exe -w apps/import-helper      # build the standalone Windows .exe
```

Environment:

- `TALLY_URL` — Tally's HTTP endpoint (default `http://localhost:9000`).
- `HELPER_PORT` — loopback port for the bridge (default `9099`).
- `APP_ORIGIN` — the deployed dashboard origin allowed by CORS (baked into the
  `.exe` at build time; localhost dev origins are always allowed).

Releases are built by `.github/workflows/release-import-helper.yml` on a
`helper-v*` tag; set the `APP_ORIGIN` Actions variable first.

**Coexisting with the connector build (same repo):** helper releases are published
as **pre-releases** (`make_latest: false`). GitHub's `releases/latest` excludes
pre-releases, so the connector version — which downloads via `releases/latest` in
the same repo — is never affected. The app's Download button hits
`/api/download/helper`, which scans for the newest `helper-v*` release and serves
only `tally-import-helper.exe` (never a fallback asset). The two downloads are
fully independent: distinct tags (`helper-v*` vs `v*`) and asset names.
