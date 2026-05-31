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

async function shouldSeed(): Promise<boolean> {
  const flag = await queryOne<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'demo_seeded'",
  );
  if (flag) return false;
  const row = await queryOne<{ count: string }>("SELECT COUNT(*) as count FROM calls");
  return parseInt(row?.count ?? "0", 10) === 0;
}

const DEMO_PHONES = [
  { phone: "+966501234567", name: "محمد العتيبي" },
  { phone: "+966502345678", name: "أحمد القحطاني" },
  { phone: "+966503456789", name: "عبدالله الشمري" },
  { phone: "+966504567890", name: "سعد المطيري" },
  { phone: "+966505678901", name: "فيصل الدوسري" },
  { phone: "+966506789012", name: "خالد الحربي" },
  { phone: "+966507890123", name: "عمر البلوي" },
  { phone: "+966508901234", name: "ناصر الزهراني" },
  { phone: "+966509012345", name: "طارق العمري" },
  { phone: "+966510123456", name: "يوسف السبيعي" },
];

async function seedData(): Promise<void> {
  logger.info("Seeding demo data into PostgreSQL...");

  const CALL_TYPES = ["INCOMING", "OUTGOING", "MISSED", "REJECTED"] as const;
  const now = Date.now();

  await transaction(async (client) => {
    for (const p of DEMO_PHONES) {
      await client.query(
        `INSERT INTO contacts (phone, name, call_count, first_seen, last_seen)
         VALUES ($1, $2, 0, $3, $3)
         ON CONFLICT (phone) DO NOTHING`,
        [p.phone, p.name, new Date(now - 30 * 86400000).toISOString()],
      );
    }

    for (let i = 0; i < 70; i++) {
      const p = DEMO_PHONES[i % DEMO_PHONES.length];
      const type = CALL_TYPES[Math.floor(Math.random() * 4)];
      const ts = new Date(now - Math.floor(Math.random() * 30) * 86400000 - Math.floor(Math.random() * 86400000));
      const duration = type === "MISSED" || type === "REJECTED" ? 0 : Math.floor(Math.random() * 300) + 10;
      const call_id = `demo_${i}_${ts.getTime()}`;

      await client.query(
        `INSERT INTO calls (call_id, device_id, phone, caller_name, type, duration, timestamp, is_first_call)
         VALUES ($1, 'demo_device', $2, $3, $4, $5, $6, $7)
         ON CONFLICT (call_id) DO NOTHING`,
        [call_id, p.phone, p.name, type, duration, ts.toISOString(), i < DEMO_PHONES.length ? 1 : 0],
      );
    }

    await client.query(
      "INSERT INTO settings (key, value) VALUES ('demo_seeded', '1') ON CONFLICT (key) DO NOTHING",
    );
  });

  logger.info("Demo data seeded successfully");
}

export async function initDb(): Promise<void> {
  await pool.query("SELECT 1");
  logger.info("PostgreSQL connected");

  if (await shouldSeed()) {
    await seedData();
  }
}
