# Rollback Strategy — Twiggy + Genie

**Core Rule:** Application rollback and database rollback are **separate concerns**. Never automatically run destructive schema reversals on production data.

## 1. Expand-and-Contract Database Migrations

1. **Expand:** Add new nullable columns, tables, or `CREATE INDEX IF NOT EXISTS` indexes (backward-compatible with the currently running release).
2. **Deploy:** Roll out the new application version that reads/writes the new schema.
3. **Contract (later release):** Drop deprecated columns/tables only after the old release is fully retired and a fresh backup is verified.

## 2. Automated Application Rollback Flow

```text
Deploy tag N -> Wait for GET /ready == 200 -> Run smoke tests
   |
   +-- PASS -> Keep traffic on tag N, retain tag N-1 image for instant revert
   |
   +-- FAIL -> Immediately shift traffic back to tag N-1, preserve logs/requestIds, alert owner
```

## 3. Manual Fast Rollback (Docker Compose)

```powershell
# Re-deploy previous known-good image tag (example: v0.2.0)
docker compose -f docker-compose.prod.yml up -d --no-deps api mcp-server
# Verify readiness
curl.exe -f http://127.0.0.1:4000/ready
curl.exe -f http://127.0.0.1:4001/health
```

## 4. Schema Recovery

- If a migration fails mid-run, `runMigrations()` rolls back that migration's transaction automatically and does **not** record it in `schema_migrations`.
- For bad data mutations, restore from the latest verified `pg_dump` backup into a staging DB first, verify row counts, and swap or selectively backfill.
