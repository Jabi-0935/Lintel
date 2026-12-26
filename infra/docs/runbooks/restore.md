# Runbook: Backup & Restore Drill

MongoDB Atlas M0 does **not** include continuous cloud backups. Backups are taken daily via `.github/workflows/backup.yml` using `infra/scripts/backup.sh` and stored encrypted in Cloudflare R2 (`house-backups`).

## 1. Manual Backup
```bash
# Local Docker Compose
BACKUP_ENCRYPTION_KEY="your-key" ./infra/scripts/backup.sh

# Production Atlas M0 + Upload to R2
MONGODB_URI="mongodb+srv://..." \
MONGODB_DB="house_prod" \
BACKUP_ENCRYPTION_KEY="your-key" \
UPLOAD_R2=1 \
BACKUP_R2_BUCKET="house-backups" \
BACKUP_R2_ENDPOINT="https://<account_id>.r2.cloudflarestorage.com" \
./infra/scripts/backup.sh
```

## 2. Dry-Run Verification (Non-Destructive)
```bash
BACKUP_ENCRYPTION_KEY="your-key" ./infra/scripts/restore.sh backups/house-house-YYYYMMDDTHHMMSSZ.dump.gz.enc --dry-run
```

## 3. Full Restore Drill (Recommended Monthly & Pre-Launch)
1. Download the latest `.dump.gz.enc` from R2 `house-backups/mongo/`.
2. Restore into a **scratch/local database** (`--target-db house_restore_drill`) first — NEVER directly overwrite production without verifying!
   ```bash
   BACKUP_ENCRYPTION_KEY="your-key" ./infra/scripts/restore.sh path/to/archive.dump.gz.enc --yes --target-db house_restore_drill
   ```
3. Verify collection counts (`users`, `properties`, `units`, `tenancies`, `charges`, `payments`, `allocations`, `bills`, `documents`, `audit_logs`).
4. For production disaster recovery, confirm maintenance window, verify target `MONGODB_URI`, and pass `--yes`.
5. Remember: uploaded files live in R2 (`house-docs-prod`), not MongoDB; `documents.storage_key` pointers remain valid as long as R2 objects are intact.
