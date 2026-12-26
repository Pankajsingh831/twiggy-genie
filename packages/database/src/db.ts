import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

export type PoolClient = pg.PoolClient;
export type QueryResultRow = pg.QueryResultRow;

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, "..", "..", "..");

let envLoaded = false;

/** Minimal .env loader (no external dotenv dependency required). */
export function loadEnvFile(envPath = resolve(REPO_ROOT, ".env")): void {
  if (envLoaded || !existsSync(envPath)) return;
  envLoaded = true;
  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export function getDatabaseUrl(): string {
  loadEnvFile();
  return process.env.DATABASE_URL ?? "postgresql://twiggy:twiggy@localhost:5432/twiggy";
}

const PLACEHOLDER_PEPPER = "replace-with-a-long-random-string";
const DEV_FALLBACK_PEPPER = "dev-insecure-pepper-change-in-production";

/**
 * Resolve HMAC token pepper.
 * SEC-01: In production (`NODE_ENV=production`), fail fast if missing, placeholder, or <32 chars.
 */
export function getTokenPepper(): string {
  loadEnvFile();
  const pepper = process.env.TOKEN_PEPPER?.trim() ?? "";
  const isInvalid = !pepper || pepper === PLACEHOLDER_PEPPER || pepper.length < 32;
  if (isInvalid) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "FATAL: TOKEN_PEPPER must be set to a random secret of at least 32 characters in production.",
      );
    }
    return DEV_FALLBACK_PEPPER;
  }
  return pepper;
}

export function getPoolConfig(connectionString: string): pg.PoolConfig {
  return {
    connectionString,
    max: Number(process.env.PG_POOL_MAX ?? 15),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS ?? 30_000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS ?? 5_000),
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS ?? 10_000),
  };
}

let sharedPool: pg.Pool | null = null;

export function getPool(connectionString?: string): pg.Pool {
  if (connectionString) {
    return new Pool(getPoolConfig(connectionString));
  }
  if (!sharedPool) {
    sharedPool = new Pool(getPoolConfig(getDatabaseUrl()));
  }
  return sharedPool;
}

export function getPoolMetrics(pool: pg.Pool) {
  return {
    totalCount: pool.totalCount,
    idleCount: pool.idleCount,
    waitingCount: pool.waitingCount,
    maxConfigured: Number(process.env.PG_POOL_MAX ?? 15),
  };
}

export async function closeSharedPool(): Promise<void> {
  if (sharedPool) {
    const p = sharedPool;
    sharedPool = null;
    await p.end();
  }
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * DB-01: Execute only unapplied migration files recorded outside `schema_migrations`,
 * each wrapped inside its own transaction.
 */
export async function runMigrations(pool: pg.Pool): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const appliedRes = await pool.query<{ version: string }>(`SELECT version FROM schema_migrations`);
  const appliedSet = new Set(appliedRes.rows.map((r) => r.version));

  const migrationsDir = resolve(REPO_ROOT, "packages", "database", "migrations");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = readFileSync(resolve(migrationsDir, file), "utf8");
    await withTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query(
        `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
        [file],
      );
    });
    newlyApplied.push(file);
  }
  return newlyApplied;
}

export async function checkDatabaseHealth(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
