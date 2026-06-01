/**
 * Migration script: normalize phone numbers in calls, contacts, and seen_callers.
 *
 * Run once:
 *   pnpm --filter @workspace/api-server migrate:phones
 *
 * What it does:
 *  1. Normalises calls.phone  (05x → +9665x, 00966x → +966x, etc.)
 *  2. Normalises contacts.phone and merges duplicates that collapse to the
 *     same canonical number (sums call_count, keeps best name, retains
 *     notes/tags/callback_done from the winner).
 *  3. Rebuilds seen_callers from the now-normalised calls table.
 */

import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env["DATABASE_URL"],
  ssl: process.env["DATABASE_URL"]?.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
});

/** SQL expression that normalises a column reference to E.164 (+9665XXXXXXXX). */
function normExpr(col: string): string {
  return `
    CASE
      WHEN ${col} LIKE '00966%'
        THEN '+966' || substring(${col} FROM 6)
      WHEN ${col} LIKE '9665%' AND ${col} NOT LIKE '+%'
        THEN '+' || ${col}
      WHEN ${col} LIKE '05%' AND length(${col}) = 10
        THEN '+966' || substring(${col} FROM 2)
      WHEN ${col} ~ '^5[0-9]{8}$'
        THEN '+966' || ${col}
      ELSE ${col}
    END
  `.trim();
}

/** Strip whitespace/punctuation then normalise. */
function stripAndNorm(col: string): string {
  const stripped = `regexp_replace(${col}, '[\\s\\-().]+', '', 'g')`;
  return normExpr(stripped);
}

async function run(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // ------------------------------------------------------------------ //
    // 1. Normalise calls.phone
    // ------------------------------------------------------------------ //
    const callsResult = await client.query(`
      WITH normed AS (
        SELECT
          call_id,
          ${stripAndNorm("phone")} AS norm_phone
        FROM calls
        WHERE phone IS NOT NULL AND phone <> ''
      )
      UPDATE calls
      SET phone = normed.norm_phone
      FROM normed
      WHERE calls.call_id = normed.call_id
        AND calls.phone IS DISTINCT FROM normed.norm_phone
    `);
    console.log(`calls.phone normalised: ${callsResult.rowCount} rows updated`);

    // ------------------------------------------------------------------ //
    // 2. Normalise contacts.phone with deduplication
    // ------------------------------------------------------------------ //

    // 2a. Identify duplicate groups: contacts that normalise to the same phone.
    //     We use `id` everywhere from here on so we never rely on the phone
    //     column being unique during intermediate steps.
    const dupeRows = await client.query<{
      norm_phone: string;
      winner_id: number;
      loser_ids: number[];
      total_call_count: string;
    }>(`
      WITH normed AS (
        SELECT
          id,
          call_count,
          ${stripAndNorm("phone")} AS norm_phone
        FROM contacts
        WHERE phone IS NOT NULL AND phone <> ''
      ),
      grouped AS (
        SELECT
          norm_phone,
          -- winner = highest call_count; lowest id as tiebreak
          (array_agg(id ORDER BY call_count DESC, id ASC))[1]     AS winner_id,
          array_agg(id ORDER BY call_count DESC, id ASC)          AS all_ids,
          SUM(call_count)                                          AS total_call_count
        FROM normed
        GROUP BY norm_phone
        HAVING count(*) > 1
      )
      SELECT
        norm_phone,
        winner_id,
        all_ids[2:]                          AS loser_ids,
        total_call_count::text
      FROM grouped
    `);

    console.log(`contacts duplicate groups: ${dupeRows.rowCount}`);

    for (const row of dupeRows.rows) {
      const { norm_phone, winner_id, loser_ids, total_call_count } = row;
      const allIds = [winner_id, ...loser_ids];
      const totalCallCount = parseInt(total_call_count, 10);

      // Find the best name across the whole group (prefer highest call_count).
      const nameResult = await client.query<{ name: string | null }>(
        `SELECT name FROM contacts
         WHERE id = ANY($1) AND name IS NOT NULL AND name <> ''
         ORDER BY call_count DESC, id ASC LIMIT 1`,
        [allIds],
      );
      const bestName = nameResult.rows[0]?.name ?? null;

      // Step A: delete losers FIRST — clears any row whose phone might already
      //         be the canonical value, preventing a uniqueness conflict when
      //         we later update the winner.
      if (loser_ids.length > 0) {
        await client.query("DELETE FROM contacts WHERE id = ANY($1)", [
          loser_ids,
        ]);
      }

      // Step B: update the winner to the canonical phone + merged aggregates.
      await client.query(
        "UPDATE contacts SET phone = $1, call_count = $2, name = $3 WHERE id = $4",
        [norm_phone, totalCallCount, bestName, winner_id],
      );

      console.log(
        `  merged ${loser_ids.length} duplicate(s) → ${norm_phone} (call_count=${totalCallCount})`,
      );
    }

    // 2b. Normalise remaining contacts that were not part of a duplicate group.
    const contactsResult = await client.query(`
      WITH normed AS (
        SELECT
          id,
          ${stripAndNorm("phone")} AS norm_phone
        FROM contacts
        WHERE phone IS NOT NULL AND phone <> ''
      )
      UPDATE contacts
      SET phone = normed.norm_phone
      FROM normed
      WHERE contacts.id = normed.id
        AND contacts.phone IS DISTINCT FROM normed.norm_phone
    `);
    console.log(
      `contacts.phone normalised (non-dupes): ${contactsResult.rowCount} rows updated`,
    );

    // ------------------------------------------------------------------ //
    // 3. Rebuild seen_callers from the now-normalised calls table
    // ------------------------------------------------------------------ //
    await client.query("TRUNCATE seen_callers");

    const seenResult = await client.query(`
      INSERT INTO seen_callers (phone, first_seen)
      SELECT
        phone,
        MIN(timestamp::timestamptz) AS first_seen
      FROM calls
      WHERE phone IS NOT NULL AND phone <> ''
      GROUP BY phone
      ON CONFLICT (phone) DO UPDATE
        SET first_seen = LEAST(seen_callers.first_seen, EXCLUDED.first_seen)
    `);
    console.log(
      `seen_callers rebuilt: ${seenResult.rowCount} rows inserted`,
    );

    await client.query("COMMIT");
    console.log("Migration complete ✓");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Migration failed – rolled back:", err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
