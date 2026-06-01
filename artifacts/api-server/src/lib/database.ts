import { Pool, PoolClient } from "pg";
import { logger } from "./logger";

const pool = new Pool({
  connectionString: process.env["DATABASE_URL"],
  ssl: process.env["DATABASE_URL"]?.includes("localhost") ? false : { rejectUnauthorized: false },
  max: 10,
});

export { pool };

export async function queryOne<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T | undefined> {
  const result = await pool.query(sql, params);
  return result.rows[0] as T | undefined;
}

export async function queryAll<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  const result = await pool.query(sql, params);
  return result.rows as T[];
}

export async function queryRun(
  sql: string,
  params?: unknown[],
): Promise<number> {
  const result = await pool.query(sql, params);
  return result.rowCount ?? 0;
}

export async function queryInsert(
  sql: string,
  params?: unknown[],
): Promise<number> {
  const result = await pool.query(sql, params);
  return (result.rows[0]?.id as number) ?? 0;
}

export async function withClient<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withClient(async (client) => {
    await client.query("BEGIN");
    try {
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

export async function getSetting(key: string): Promise<string | null> {
  const row = await queryOne<{ value: string }>(
    "SELECT value FROM settings WHERE key = $1",
    [key],
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await pool.query(
    "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [key, value],
  );
}

export async function initDb(): Promise<void> {
  await pool.query("SELECT 1");
  logger.info("PostgreSQL connected");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seen_callers (
      phone       TEXT        PRIMARY KEY,
      first_seen  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Backfill historical calls into seen_callers.
  // Normalization is done entirely in SQL so grouping and MIN happen AFTER
  // all format variants are collapsed to the same canonical phone key.
  // ON CONFLICT … LEAST ensures reruns are idempotent and self-healing.
  const result = await pool.query(`
    INSERT INTO seen_callers (phone, first_seen)
    SELECT
      CASE
        WHEN p LIKE '00966%'
          THEN '+966' || substring(p FROM 6)
        WHEN p LIKE '9665%' AND p NOT LIKE '+%'
          THEN '+' || p
        WHEN p LIKE '05%' AND length(p) = 10
          THEN '+966' || substring(p FROM 2)
        WHEN p ~ '^5[0-9]{8}$'
          THEN '+966' || p
        ELSE p
      END                          AS norm_phone,
      MIN(timestamp::timestamptz)  AS first_seen
    FROM (
      SELECT regexp_replace(phone, '[\\s\\-().]+', '', 'g') AS p,
             timestamp
      FROM calls
      WHERE phone IS NOT NULL AND phone <> ''
    ) cleaned
    GROUP BY norm_phone
    ON CONFLICT (phone) DO UPDATE
      SET first_seen = LEAST(seen_callers.first_seen, EXCLUDED.first_seen)
  `);

  const backfilled = result.rowCount ?? 0;
  if (backfilled > 0) {
    logger.info({ count: backfilled }, "seen_callers backfilled from calls");
  }

  logger.info("seen_callers schema ready");
}
