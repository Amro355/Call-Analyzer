import { Pool, PoolClient } from "pg";
import { logger } from "./logger";
import { normalizePhone } from "./newCallers";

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

  const existing = await pool.query(
    "SELECT COUNT(*)::int AS cnt FROM seen_callers",
  );
  const alreadyFilled = (existing.rows[0]?.cnt ?? 0) > 0;

  if (!alreadyFilled) {
    const callPhones = await pool.query<{ phone: string; first_seen: Date }>(
      `SELECT phone, MIN(timestamp::timestamptz) AS first_seen
       FROM calls
       WHERE phone IS NOT NULL AND phone <> ''
       GROUP BY phone`,
    );
    for (const row of callPhones.rows) {
      const normalized = normalizePhone(row.phone);
      await pool.query(
        `INSERT INTO seen_callers (phone, first_seen)
         VALUES ($1, $2)
         ON CONFLICT (phone) DO NOTHING`,
        [normalized, row.first_seen],
      );
    }
    if (callPhones.rows.length > 0) {
      logger.info(
        { count: callPhones.rows.length },
        "seen_callers backfilled from calls",
      );
    }
  }

  logger.info("seen_callers schema ready");
}
