# Runbook: Rollback

## Backend Rollback (Render)
1. Open Render Dashboard → **House API** → **Events / Deploys**.
2. Locate the last known healthy deploy and click **Rollback to this deploy**.
3. Wait for health check `/api/v1/health` to return `200` (`db: ok`, `storage: ok`).
4. Check Sentry for error rate drop.

## Frontend Rollback (Cloudflare Pages / Vercel)
1. Open Cloudflare Pages → **Deployments** (or Vercel → **Deployments**).
2. Select the previous production deployment and click **Rollback to this deployment** (instant atomic cutover).

## Database Considerations
- House v1 uses additive MongoDB schemas and idempotent startup index creation.
- If a bad release introduced corrupt money writes, **stop traffic**, verify scope in `audit_logs`, and execute [`restore.md`](./restore.md) only if data corruption cannot be corrected via standard edit/cancel endpoints.
