# Runbook: Scaling & Upgrading Off Free Tier

House v1 is designed for 1–5 properties (<30 flats) on free tier, tested up to `30 flats × 36 months` and `50` concurrent users (`p95 < 200 ms`). Upgrade only when hitting one of the triggers below.

## Upgrade Triggers & Path

| Component | Trigger to Upgrade | Next Tier / Action | Cost Estimate |
|---|---|---|---|
| **Backend (Render Free)** | Cold starts (~30–50s) disrupt daily owner workflow, or RAM > 400 MB | Upgrade Render Web Service to **Starter ($7/mo)** (always-on, no cold start, 512 MB+ RAM) or Fly.io 2× shared-cpu-1x | ~$5–$7/mo |
| **Database (Atlas M0)** | Storage > 400 MB (80% of 512 MB), > 400 concurrent connections, or need automated point-in-time cloud backups | Upgrade Atlas cluster in-place to **M2/M10** (zero code changes; same `MONGODB_URI` & replica set transactions) | ~$9–$57/mo |
| **Object Storage (R2)** | Storage > 8 GB (80% of 10 GB free) | Pay-as-you-go R2 ($0.015/GB/mo, zero egress fees) — automatic with billing card | <$1/mo |
| **Email (Resend/Brevo)** | > 100 emails/day (likely only in v2/v3 when tenant notifications ship) | Paid tier ($15–$20/mo) | ~$15–$20/mo |
| **Observability (Sentry)** | > 5,000 events/mo | Fix noisy errors first; or Sentry Team plan | $26/mo |

## Migration Notes
- **Zero vendor lock-in**: Backend is standard Docker/FastAPI, DB is standard MongoDB 7, storage is standard S3 API, frontend is static Vite bundle.
- Migrating Render → Fly.io/VPS or Atlas M0 → self-hosted Mongo replica set requires only updating env vars and running `infra/scripts/backup.sh` + `restore.sh`.
