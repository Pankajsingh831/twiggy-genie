# Disaster Recovery Plan — Twiggy + Genie

## Targets

- **RPO (Recovery Point Objective):** ≤ 1 hour (automated hourly incremental / daily full backups in managed PostgreSQL).
- **RTO (Recovery Time Objective):** ≤ 30 minutes (container redeploy + restore from verified snapshot).

## Backup Procedure (PostgreSQL)

```bash
pg_dump --format=custom --no-owner "$DATABASE_URL" > "backup-$(date +%Y%m%d-%H%M).dump"
```

Store encrypted backups off-host (object storage with versioning & retention). Never commit dumps to git.

## Restore Procedure

```bash
# 1. Provision clean PostgreSQL 16 instance
# 2. Restore dump
pg_restore --no-owner --dbname="$RESTORE_DATABASE_URL" backup-YYYYMMDD-HHMM.dump
# 3. Verify row counts
psql "$RESTORE_DATABASE_URL" -c "SELECT 'restaurants', count(*) FROM restaurants UNION ALL SELECT 'dishes', count(*) FROM dishes UNION ALL SELECT 'orders', count(*) FROM orders;"
# 4. Run idempotent migrations check & start API/MCP
npm run db:import
```

## Secret Compromise / Rotation Checklist

1. Rotate `GEMINI_API_KEY` in Google AI Studio.
2. Rotate `TOKEN_PEPPER` (invalidates all existing bearer tokens & confirmation IDs — users re-authenticate cleanly).
3. Rotate PostgreSQL credentials in the managed DB console and secret manager.
4. Redeploy `api` and `mcp-server` and verify `GET /ready` and `GET /health`.
