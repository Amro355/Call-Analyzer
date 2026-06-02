import { Router, type IRouter } from "express";
import { pool, getSetting, setSetting } from "../lib/database";

const router: IRouter = Router();

/**
 * Normalize a phone number using the same SQL expression used in database.ts initDb backfill
 * and in seen_callers inserts, so legacy format variants collapse to the same canonical key.
 */
const NORMALIZE_PHONE_SQL = `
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

router.post("/admin/recompute-first-calls", async (req, res): Promise<void> => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const totalResult = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM calls",
    );
    const total: number = totalResult.rows[0]?.cnt ?? 0;

    // Reset every call to not-first
    await client.query("UPDATE calls SET is_first_call = 0");

    // Mark as is_first_call = 1 only the earliest call per canonical phone number,
    // joined against seen_callers so the grouping matches the authoritative registry.
    // DISTINCT ON (norm_phone) with ORDER BY timestamp ASC, id ASC picks the
    // single earliest call for each normalized phone that exists in seen_callers.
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

    await Promise.all([
      setSetting("recompute_last_run_at", new Date().toISOString()),
      setSetting("recompute_last_updated", String(updated)),
    ]);

    res.json({ updated, total });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

router.get("/admin/recompute-status", async (_req, res): Promise<void> => {
  const [lastRunAt, lastUpdatedRaw] = await Promise.all([
    getSetting("recompute_last_run_at"),
    getSetting("recompute_last_updated"),
  ]);
  res.json({
    lastRunAt: lastRunAt ?? null,
    lastUpdatedCount: lastUpdatedRaw != null ? Number(lastUpdatedRaw) : null,
  });
});

export default router;
