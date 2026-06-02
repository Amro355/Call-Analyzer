import { Pool, PoolClient } from "pg";
import { logger } from "./logger";

/**
 * Shared SQL expression that normalises a Saudi phone number to E.164.
 * Must stay in sync with the JS version in newCallers.ts and the SQL in initDb.
 */
export const NORMALIZE_PHONE_SQL = `
  CASE
    WHEN regexp_replace(phone, '[\\s\\-().]+', '', 'g') LIKE '00966%'
      THEN '+966' || substring(regexp_replace(phone, '[\\s\\-().]+', '', 'g') FROM 6)
    WHEN regexp_replace(phone, '[\\s\\-().]+', '', 'g') LIKE '9665%'
      AND phone NOT LIKE '+%'
      THEN '+' || regexp_replace(phone, '[\\s\\-().]+', '', 'g')
    WHEN regexp_replace(phone, '[\\s\\-().]+', '', 'g') LIKE '05%'
      AND length(regexp_replace(phone, '[\\s\\-().]+', '', 'g')) = 10
      THEN '+966' || substring(regexp_replace(phone, '[\\s\\-().]+', '', 'g') FROM 2)
    WHEN regexp_replace(phone, '[\\s\\-().]+', '', 'g') ~ '^5[0-9]{8}$'
      THEN '+966' || regexp_replace(phone, '[\\s\\-().]+', '', 'g')
    ELSE regexp_replace(phone, '[\\s\\-().]+', '', 'g')
  END
`;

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

export interface RecomputeResult {
  updated: number;
  total: number;
}

/**
 * Resets is_first_call on every call row, then marks the single earliest call
 * per canonical phone number as is_first_call = 1.
 * Extracted here so it can be called both from the admin route and from initDb.
 */
export async function recomputeFirstCalls(): Promise<RecomputeResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const totalResult = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM calls",
    );
    const total: number = totalResult.rows[0]?.cnt ?? 0;

    await client.query("UPDATE calls SET is_first_call = 0");

    const markResult = await client.query(`
      WITH normalized AS (
        SELECT
          id,
          (${NORMALIZE_PHONE_SQL}) AS norm_phone,
          timestamp
        FROM calls
        WHERE phone IS NOT NULL AND phone <> ''
      ),
      first_per_phone AS (
        SELECT DISTINCT ON (n.norm_phone) n.id
        FROM normalized n
        INNER JOIN seen_callers sc ON sc.phone = n.norm_phone
        ORDER BY n.norm_phone, n.timestamp ASC, n.id ASC
      )
      UPDATE calls
      SET is_first_call = 1
      WHERE id IN (SELECT id FROM first_per_phone)
    `);
    const updated: number = markResult.rowCount ?? 0;

    await client.query("COMMIT");
    return { updated, total };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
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

  // Auto-recompute first-call flags if the pending flag was set (e.g. after a
  // logic change or manual trigger via POST /api/admin/schedule-recompute).
  const pendingFlag = await getSetting("recompute_first_calls_pending");
  if (pendingFlag === "true") {
    logger.info("recompute_first_calls_pending flag detected — running recomputeFirstCalls");
    try {
      const { updated, total } = await recomputeFirstCalls();
      logger.info({ updated, total }, "Startup recompute complete");
      // Clear the flag so it doesn't run again on the next restart
      await pool.query("DELETE FROM settings WHERE key = 'recompute_first_calls_pending'");
    } catch (err) {
      logger.error({ err }, "Startup recompute failed — flag not cleared, will retry next restart");
    }
  }
}
