# House v1 — Production Provisioning & Architecture (Free Tier)

This document describes the Phase 9 free-tier production topology, resource limits, required secrets, and upgrade triggers.

## 1. Free-Tier Stack

| Component | Provider | Free-Tier Limits | Notes |
|---|---|---|---|
| **Database** | **MongoDB Atlas M0** | 512 MB storage, shared RAM, 500 max connections, replica set (transactions supported) | **No continuous/cloud backups on M0** → covered by `backup.yml` + `infra/scripts/backup.sh` |
| **Object Storage** | **Cloudflare R2** | 10 GB storage, 1M Class A / 10M Class B ops/mo, free egress | Separate buckets for `house-docs-prod` and `house-backups` |
| **Backend API** | **Render Free Web Service** (or Fly/Railway equivalent) | 512 MB RAM, 0.1 CPU, spins down after 15 min idle (~30–50s cold start) | External cron hits `/health` & `/internal/jobs/run-daily` |
| **Frontend Web** | **Cloudflare Pages** (or Vercel Hobby) | Unlimited static bandwidth (CF Pages), PR preview deploys | Plain static SPA (no PWA per Decision #44) |
| **Email** | **Resend** or **Brevo** | Resend: 3,000/mo (100/day); Brevo: 300/day | Used for password-reset emails in v1 |
| **Error Tracking** | **Sentry Developer (Free)** | 5k errors/mo, 1 user | Backend + Web (`SENTRY_DSN`, `VITE_SENTRY_DSN`) |
| **Cron / Keep-Alive** | **GitHub Actions** (`backup.yml`) + optional `cron-job.org` | Scheduled daily triggers | Calls `POST /api/v1/internal/jobs/run-daily` (`00:05 IST`) + `/api/v1/health` |

## 2. Provisioning Checklist (`P9-INF-01` / `P9-INF-03`)

1. **MongoDB Atlas M0**:
   - Create an M0 cluster in the region closest to the Render service (e.g., `ap-south-1` Mumbai / `aws-ap-south-1` or `us-east-1`).
   - Create dedicated app DB user (`house_app`) with `readWrite` on `house_prod`, and backup user (`house_backup`) with `read` / `backup`.
   - Restrict Network Access (allowlist Render outbound IPs or `0.0.0.0/0` only if dynamic free-tier IPs require it, paired with strong 32+ char credentials and TLS).
   - Verify replica-set connection string (`mongodb+srv://...`) supports multi-document transactions.
2. **Cloudflare R2**:
   - Provision `house-docs-prod` and `house-backups` per [`r2.md`](./r2.md).
3. **Render Backend**:
   - Runtime: Python 3.12+ / Docker, root directory `backend/`, start command:
     `uv run uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Health check path: `/api/v1/health`
   - Set all required env vars (see §3). Startup fails fast if `APP_ENV=prod` and `JWT_SECRET` is default/weak or `ID_ENCRYPTION_KEY` is missing.
4. **Cloudflare Pages / Vercel Frontend**:
   - Root directory: `web/`
   - Build command: `pnpm install --frozen-lockfile && pnpm build`
   - Output directory: `dist`
   - Configure SPA fallback rewrite (`/* -> /index.html`).
   - Set `VITE_API_BASE_URL=https://<api-domain>/api/v1` and `VITE_SENTRY_DSN`.
5. **Domain & TLS**:
   - Enforce HTTPS only (`HSTS` enabled in backend security headers & Cloudflare SSL `Full (strict)`).
   - Update `CORS_ORIGINS` and `WEB_BASE_URL` on backend to exact HTTPS frontend origin (`https://app.example.com`).

## 3. Required Production Secrets

### Backend Host Env Vars
- `APP_ENV=prod`
- `TZ_BUSINESS=Asia/Kolkata`
- `MONGODB_URI=mongodb+srv://...`
- `MONGODB_DB=house_prod`
- `JWT_SECRET` (64 random hex/base64 chars)
- `JWT_ACCESS_TTL_MIN=15`
- `JWT_REFRESH_TTL_DAYS=30`
- `ID_ENCRYPTION_KEY` (base64-encoded 32-byte AES-256-GCM key)
- `CORS_ORIGINS=https://app.example.com`
- `WEB_BASE_URL=https://app.example.com`
- `S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com`
- `S3_BUCKET=house-docs-prod`
- `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `S3_REGION=auto`
- `INTERNAL_JOB_SECRET` (32+ random chars)
- `EMAIL_PROVIDER=resend` (or `brevo`)
- `EMAIL_API_KEY` / `EMAIL_FROM=House <no-reply@example.com>`
- `SENTRY_DSN`

### GitHub Actions Secrets
- `RENDER_DEPLOY_HOOK_URL` (backend deploy trigger)
- `PROD_API_URL` (e.g. `https://api.example.com`)
- `INTERNAL_JOB_SECRET` (matches backend)
- `PROD_MONGODB_URI` (Atlas backup user URI)
- `MONGODB_DB=house_prod`
- `BACKUP_ENCRYPTION_KEY` (stored offline in password manager too!)
- `BACKUP_R2_BUCKET=house-backups`
- `BACKUP_R2_ENDPOINT`
- `BACKUP_R2_ACCESS_KEY_ID` / `BACKUP_R2_SECRET_ACCESS_KEY`
- `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_PAGES_PROJECT` (or Vercel equivalents)

## 4. Scheduler Reliability on Free Tier (`P9-INF-04`)

Because Render free web services sleep after 15 minutes of inactivity, in-process APScheduler jobs will not wake a sleeping container at `00:05 Asia/Kolkata`.
1. `.github/workflows/backup.yml` runs daily at `18:35 UTC` (`00:05 Asia/Kolkata`), wakes `/api/v1/health` with retries, and invokes `POST /api/v1/internal/jobs/run-daily` with `X-Job-Secret`.
2. Backend startup also runs an idempotent catch-up sweep (`status_job` then `rent_job`).
3. Configure an external uptime monitor (e.g., UptimeRobot / Better Stack free tier) on `GET /api/v1/health` + alert if `run-daily` fails or no heartbeat audit entry appears for >36h.
4. See [`runbooks/scale-upgrade.md`](./runbooks/scale-upgrade.md) for exit/upgrade paths when moving off free tier.
