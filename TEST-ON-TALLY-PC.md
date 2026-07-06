# Testing the Tally Sync connector on the Tally PC

Follow these steps on the Windows PC where **TallyPrime** is installed. It takes
about 10 minutes. At the end, your accounting data should appear in the dashboard
at **https://tally-sync-web.vercel.app**.

---

## Step 1 — Get TallyPrime ready

1. **Open TallyPrime** and **load the company** you want to sync (the data won't
   read unless a company is open).

2. **Turn on Tally's web server** so the connector can read it:
   - Press **F1 (Help) → Settings → Connectivity**
     *(on some versions: **F1 → Settings → Advanced Configuration**)*.
   - Set **"TallyPrime is acting as"** to **Both** (or **Server**).
   - Set **Port** to **9000**.
   - Accept/Save.

3. **Confirm it's on:** open a web browser on the same PC and go to
   **http://localhost:9000**
   - If you see a page/text response (not "can't connect"), the server is on. ✅
   - If the browser can't connect, re-check step 2 (and that Tally is open).

---

## Step 2 — Generate a pairing code (in the dashboard)

1. On any device, open **https://tally-sync-web.vercel.app** and sign in.
2. Go to **Connectors** (left menu).
3. Click **Generate pairing code**. You'll get a code like `TALLY-7Q2K-9XZ`.
   - It's valid for ~15 minutes and can be used once. Keep this tab open.

---

## Step 3 — Download & install the connector

On the **Tally PC**:

1. On the **Connectors** page, click **Download for Windows**
   *(or open directly: **https://tally-sync-web.vercel.app/api/download/connector**)*.
2. Run the downloaded **`TallySyncConnectorSetup.exe`**.
   - Windows may show a "Windows protected your PC" warning (the app isn't
     code-signed yet). Click **More info → Run anyway**.
   - Approve the admin prompt (it needs admin to install the background task).
3. In the wizard, **paste the pairing code** from Step 2 and click through to
   **Finish**.

That's it — the connector is now paired and set to run automatically at every
startup.

---

## Step 4 — Check it's working

1. Back in the dashboard, open the **Connectors** page and look under **Devices** —
   your PC should appear with a **"Last seen"** time of a few seconds/minutes ago. ✅
2. Open the **Overview** page. Within **~2 minutes** (one sync cycle) you should
   see your **Cash & Bank**, **Receivables**, **Payables**, and ledger counts.
3. Open **Ledgers** — your Tally ledgers should be listed with balances.

If the data shows up, you're done — it will keep syncing automatically.

---

## Step 5 — If data does NOT appear (run it once, visibly)

This first run is the first time the connector reads *real* Tally data, so if
nothing shows up we want to see the logs. On the Tally PC:

1. Press **Start**, type **cmd**, open **Command Prompt**.
2. Paste this and press Enter:
   ```
   "C:\Program Files\TallySync\tally-sync-connector.exe" --once
   ```
3. Watch the output for a few seconds. You're looking for lines like:
   - `Connected to TallyPrime`
   - `Synced ledgers` … `"ledgers": 42`
   - `Synced vouchers` … `"vouchers": 130`

4. **Copy everything it printed** (right-click → Select All → Enter to copy) and
   send it back. If there's an error or the counts are `0`, that output tells us
   exactly what to fix.

---

## Quick troubleshooting

| Symptom | Likely cause / fix |
|--------|--------------------|
| `TallyPrime is not reachable` | Tally isn't open, no company loaded, or the web server/port 9000 isn't enabled (Step 1). |
| Device shows in dashboard but **no data** | A company may not be selected — on the **Connectors** page, pick the company under **Company to sync**. Or run Step 5 to see the logs. |
| `Device token rejected (401)` | The pairing code expired or the device was revoked. Generate a fresh code and re-run the installer. |
| Nothing downloads / 404 | The installer release may not be published yet — tell me and I'll check. |
| "Last seen" never updates | The connector can't reach the internet, or Windows Firewall is blocking it. Allow outbound HTTPS for the app. |

---

## Notes

- The connector only makes **outbound** connections — it never opens a port on
  the PC, and it never changes anything in Tally (read-only).
- Once installed, it runs quietly in the background and starts on every reboot.
  The office PC can be turned off; the last-synced data stays visible in the
  dashboard.
- To reconfigure later (new code, or Tally details changed): **Start Menu →
  "Reconfigure Tally Sync"**.
