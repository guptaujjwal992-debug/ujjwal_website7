# Deploying EMPLOY (Render or Railway)

EMPLOY is one Node process plus one SQLite file, so the host must offer **a persistent disk/volume**
mounted at `/data` (the Dockerfile sets `DATA_DIR=/data`). Without it, every restart wipes the database.
Vercel/Netlify-style serverless hosts do not fit this app.

Push the repo to GitHub first (`git push origin main`); both hosts deploy from it.

## Environment variables

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` (already set in the Dockerfile) |
| `JWT_SECRET` | **required**. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Do not change later: it also encrypts admin MFA secrets |
| `DATA_DIR` | `/data` (already set) |
| `TRUST_PROXY` | `1` |
| `APP_URL` | your public URL, e.g. `https://employ.onrender.com` (used in password-reset emails) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | optional first admin. If `ADMIN_PASSWORD` is empty a random one is printed **once** in the deploy log |
| `RESEND_API_KEY`, `MAIL_FROM` | optional, for real password-reset emails (otherwise they are printed to the log) |
| `GOOGLE_MAPS_API_KEY`, `AI_API_KEY` | optional |

`PORT` is injected by the host; the app reads it.

## Render

1. Render dashboard → **New → Blueprint** → pick the GitHub repo. It reads `render.yaml` (Docker, 1 GB disk at `/data`, health check `/api/health`, `JWT_SECRET` auto-generated).
2. Fill the prompted values (`APP_URL`, optional keys).
3. `render.yaml` is the free demo (no disk, data resets on restart, seeded with demo jobs). For real data, rename `render.paid.yaml` to `render.yaml` (Starter plan + 1 GB disk).

## Railway

1. **New Project → Deploy from GitHub repo**. It builds the `Dockerfile` (see `railway.json`, health check `/api/health`).
2. **Variables**: set `JWT_SECRET`, `TRUST_PROXY=1`, `APP_URL`, and the optional ones above.
3. **Volume**: service → *Settings → Volumes → Add Volume*, mount path `/data` (this cannot be set in `railway.json`).
4. **Settings → Networking → Generate Domain**, then put that URL in `APP_URL` and redeploy.

## After the first deploy

* Open the log and copy the one-time admin password (if you did not set `ADMIN_PASSWORD`).
* Log in as admin → **Admin → Settings** and turn on two-step verification; admin tools stay locked until you do.
* Backups: run `sqlite3 /data/employ.db "VACUUM INTO '/data/backup.db'"` from the host shell (do not copy the live file).
* Upgrades: push to `main`; the schema migrates itself on start.
