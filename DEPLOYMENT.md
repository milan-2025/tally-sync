# Deploying Tally Sync

The **dashboard + API** (`apps/web`) deploys to **Vercel**. The **connector**
does NOT deploy — it runs on the office PC next to TallyPrime (see
[apps/connector/README.md](apps/connector/README.md)).

This is a one-time setup. After it, you push to Git and Vercel redeploys itself.

---

## 0. What you need

- A **GitHub** (or GitLab/Bitbucket) account — to host the code.
- Your **MongoDB Atlas** cluster (already set up).
- A free **Upstash Redis** database — for rate limiting across servers.
- A **Vercel** account (free "Hobby" plan is fine to start).

---

## 1. Push the code to GitHub

The repo is local right now. Create an empty repo on GitHub, then:

```bash
git add .
git commit -m "Tally Sync — phases 1-3"
git branch -M main
git remote add origin https://github.com/<you>/tally-sync.git
git push -u origin main
```

> `.env.local` and other secrets are git-ignored — they will NOT be pushed. You
> set them directly in Vercel (step 4).

---

## 2. Open MongoDB Atlas to Vercel

Vercel's servers have changing IPs, so Atlas must accept connections from anywhere:

1. Atlas → **Network Access** → **Add IP Address** → **Allow access from anywhere**
   (`0.0.0.0/0`) → Confirm.
2. This is safe because the connection still requires your username + password
   (which live only in Vercel's env vars).

Also make sure your `MONGODB_URI` ends with a database name, e.g.
`…mongodb.net/tally_sync?…` (it does in the current `.env.local`).

---

## 3. Create the Upstash Redis database

1. Go to https://upstash.com → sign up → **Create Database** (pick a region near
   your Vercel region).
2. On the database page, copy the **REST URL** and **REST TOKEN** (not the
   redis:// URL). You'll paste these in step 4 as `UPSTASH_REDIS_REST_URL` and
   `UPSTASH_REDIS_REST_TOKEN`.

> Skipping this is OK to start — the app falls back to per-server in-memory rate
> limiting. Add Redis before you have real traffic.

---

## 4. Import the project into Vercel

1. Vercel → **Add New… → Project** → import your GitHub repo.
2. **Root Directory:** click **Edit** and set it to **`apps/web`**. ← important
   (this is a monorepo; Vercel still installs from the repo root automatically).
3. **Framework Preset:** Next.js (auto-detected). Leave build/output commands default.
4. **Environment Variables** — add these (Production + Preview):

   | Name | Value |
   |------|-------|
   | `MONGODB_URI` | your Atlas connection string |
   | `AUTH_SECRET` | a fresh secret — generate with `npx auth secret` or `openssl rand -base64 32` |
   | `AUTH_TRUST_HOST` | `true` |
   | `PAIRING_CODE_TTL_MINUTES` | `15` |
   | `UPSTASH_REDIS_REST_URL` | from Upstash (optional) |
   | `UPSTASH_REDIS_REST_TOKEN` | from Upstash (optional) |
   | `NEXT_PUBLIC_APP_URL` | leave blank for now; set after step 5 |
   | `NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL` | optional — where you host the installer |

   You do **not** need the `DEV_*` seed vars in production — you'll create your
   account through the signup page instead of seeding.

5. Click **Deploy**. First build takes ~2 minutes.

---

## 5. Point the app at its real URL

After deploy, Vercel gives you a URL like `https://tally-sync-xyz.vercel.app`.

1. Vercel → Project → **Settings → Environment Variables**: set
   `NEXT_PUBLIC_APP_URL` (and, if login misbehaves, add `AUTH_URL`) to that URL.
2. **Redeploy** (Deployments → ⋯ → Redeploy) so the new values take effect.
3. (Optional) Add a **custom domain** under Settings → Domains, then use that URL
   instead.

---

## 6. Create your account

Open `https://<your-url>/signup`, create your organization and owner login.
That's it — no seeding needed in production. Every new business signs up the
same way and gets its own isolated data.

---

## 7. Connect a Tally PC (your colleague)

On the PC where TallyPrime runs:

1. In your dashboard → **Connectors** → **Generate pairing code**.
2. Get the connector onto that PC. Either:
   - **Installer:** `npm run build:exe -w apps/connector`, then build the
     installer (`iscc installer\tally-sync.iss`), host
     `TallySyncConnectorSetup.exe`, and set `NEXT_PUBLIC_CONNECTOR_DOWNLOAD_URL`
     so the dashboard's **Download for Windows** button serves it; **or**
   - **Just the exe:** copy `apps/connector/release/tally-sync-connector.exe`.
3. Run setup and point it at your **production URL** (not localhost):
   ```
   tally-sync-connector.exe --setup
   ```
   Enter the **Cloud API URL** = `https://<your-url>`, paste the pairing code,
   and choose the company. The URL, token and company are saved locally, so the
   connector keeps using them on every run.
4. Install it as a background service so it runs on boot:
   ```
   tally-sync-connector.exe --install-service      (or use the installer)
   ```

Within one sync cycle, your Tally data appears in the dashboard — from any device.

---

## Continuous deploys

From now on, every `git push` to `main` triggers a Vercel redeploy automatically.
Preview deploys are created for pull requests.

## Common issues

- **Build fails on `@tally-sync/shared`** → confirm Root Directory is `apps/web`;
  Vercel installs from the repo root so the workspace package resolves.
- **DB connection timeouts** → Atlas Network Access must include `0.0.0.0/0`.
- **Login redirect loops** → set `AUTH_URL` to the exact production URL and redeploy.
- **Connector hits localhost** → re-run `--setup` and enter the production URL,
  or set the `API_BASE_URL` env var on that PC.
