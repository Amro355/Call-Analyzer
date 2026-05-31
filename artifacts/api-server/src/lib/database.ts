import Database from "better-sqlite3";
import path from "path";
import { mkdirSync } from "fs";
import { fileURLToPath } from "url";
import { logger } from "./logger";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Resolves to artifacts/calls.db (two levels up from dist/).
// DB files are in .gitignore so merges never overwrite live data.
const DB_PATH =
  process.env["DB_PATH"] || path.join(__dirname, "..", "..", "calls.db");

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!_db) {
    // Ensure parent directory exists (important for /data/calls.db in production)
    mkdirSync(path.dirname(DB_PATH), { recursive: true });
    _db = new Database(DB_PATH);
    _db.pragma("journal_mode = WAL");
    _db.pragma("foreign_keys = ON");
    initSchema(_db);
    if (shouldSeed(_db)) {
      seedData(_db);
    }
  }
  return _db;
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT UNIQUE NOT NULL,
      device_name TEXT,
      phone_number TEXT,
      owner_name TEXT,
      last_sync TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT UNIQUE NOT NULL,
      name TEXT,
      call_count INTEGER DEFAULT 0,
      first_seen TEXT,
      last_seen TEXT,
      tags TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT UNIQUE NOT NULL,
      device_id TEXT,
      phone TEXT NOT NULL,
      caller_name TEXT,
      type TEXT CHECK(type IN ('INCOMING','OUTGOING','MISSED','REJECTED')),
      duration INTEGER DEFAULT 0,
      timestamp TEXT NOT NULL,
      is_first_call INTEGER DEFAULT 0,
      synced_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_calls_timestamp ON calls(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_calls_type ON calls(type);
    CREATE INDEX IF NOT EXISTS idx_calls_phone ON calls(phone);
    CREATE INDEX IF NOT EXISTS idx_calls_device ON calls(device_id);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS call_analysis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT,
      call_id TEXT,
      filename TEXT,
      transcription TEXT,
      summary TEXT,
      sentiment TEXT,
      topics TEXT,
      action_items TEXT,
      language TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_analysis_phone ON call_analysis(phone);
    CREATE INDEX IF NOT EXISTS idx_analysis_created ON call_analysis(created_at DESC);
  `);

  // Migrations: add new columns to existing tables if they don't exist yet
  const migrations = [
    `ALTER TABLE contacts ADD COLUMN callback_done INTEGER DEFAULT 0`,
    `ALTER TABLE call_analysis ADD COLUMN customer_evaluation TEXT`,
    // Deduplicate call_analysis rows before creating UNIQUE index — keep the MAX(id) per call_id
    `DELETE FROM call_analysis WHERE call_id IS NOT NULL AND id NOT IN (SELECT MAX(id) FROM call_analysis WHERE call_id IS NOT NULL GROUP BY call_id)`,
    // Now safe to create UNIQUE index (no duplicates remain)
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_analysis_call_id_unique ON call_analysis(call_id) WHERE call_id IS NOT NULL`,
    // Add status tracking: pending | done | failed (existing rows default to 'done')
    `ALTER TABLE call_analysis ADD COLUMN status TEXT DEFAULT 'done'`,
    `ALTER TABLE call_analysis ADD COLUMN error_message TEXT`,
    // Path to the stored audio in object storage (for automatic retry without re-upload)
    `ALTER TABLE call_analysis ADD COLUMN audio_object_path TEXT`,
  ];
  for (const sql of migrations) {
    try { db.exec(sql); } catch { /* column already exists */ }
  }
}

export function getSetting(key: string): string | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
    .run(key, value);
}

function shouldSeed(db: Database.Database): boolean {
  // Once the permanent flag is set, NEVER re-seed — even if the calls table is
  // later emptied (e.g. user clears data, DB path changes during a deploy, etc.)
  const flag = db
    .prepare("SELECT value FROM settings WHERE key = 'demo_seeded'")
    .get() as { value: string } | undefined;
  if (flag) return false;
  const row = db.prepare("SELECT COUNT(*) as count FROM calls").get() as {
    count: number;
  };
  return row.count === 0;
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
  { phone: "+966511234567", name: "إبراهيم الغامدي" },
  { phone: "+966512345678", name: "عبدالرحمن العسيري" },
  { phone: "+966513456789", name: "صالح الرشيدي" },
  { phone: "+966514567890", name: "محمود الجعيدي" },
  { phone: "+966515678901", name: "علي الشهري" },
  { phone: "+966516789012", name: null },
  { phone: "+966517890123", name: null },
  { phone: "+966518901234", name: "حمد العنزي" },
  { phone: "+966519012345", name: "بدر الرويلي" },
  { phone: "+966520123456", name: "وليد المالكي" },
];

const DEVICES = [
  { id: "demo-device-001", name: "Samsung Galaxy S23", owner: "أحمد" },
  { id: "demo-device-002", name: "Samsung Galaxy A54", owner: "محمد" },
];

const CALL_TYPES = [
  "INCOMING",
  "OUTGOING",
  "MISSED",
  "REJECTED",
] as const;

function seedData(db: Database.Database): void {
  logger.info("Seeding demo data...");

  // Insert devices
  const insertDevice = db.prepare(`
    INSERT OR IGNORE INTO devices (device_id, device_name, owner_name, last_sync)
    VALUES (?, ?, ?, datetime('now'))
  `);
  for (const d of DEVICES) {
    insertDevice.run(d.id, d.name, d.owner);
  }

  const insertContact = db.prepare(`
    INSERT OR IGNORE INTO contacts (phone, name, call_count, first_seen, last_seen)
    VALUES (?, ?, 0, ?, ?)
  `);

  const insertCall = db.prepare(`
    INSERT OR IGNORE INTO calls (call_id, device_id, phone, caller_name, type, duration, timestamp, is_first_call)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const updateContact = db.prepare(`
    UPDATE contacts SET call_count = call_count + 1, last_seen = ? WHERE phone = ?
  `);

  const now = Date.now();
  const seenPhones = new Set<string>();
  let callIndex = 0;

  // Generate 70 demo calls spread over last 30 days
  const seedTx = db.transaction(() => {
    for (let i = 0; i < 70; i++) {
      const daysAgo = Math.floor(Math.random() * 30);
      const hoursAgo = Math.floor(Math.random() * 24);
      const ts = new Date(now - daysAgo * 86400000 - hoursAgo * 3600000);
      const timestamp = ts.toISOString();

      const contact = DEMO_PHONES[callIndex % DEMO_PHONES.length];
      callIndex++;

      const type = CALL_TYPES[Math.floor(Math.random() * CALL_TYPES.length)];
      const duration =
        type === "MISSED" || type === "REJECTED"
          ? 0
          : Math.floor(Math.random() * 600) + 10;
      const device = DEVICES[Math.floor(Math.random() * DEVICES.length)];
      const isFirst = seenPhones.has(contact.phone) ? 0 : 1;

      if (isFirst) {
        insertContact.run(
          contact.phone,
          contact.name,
          timestamp,
          timestamp,
        );
        seenPhones.add(contact.phone);
      } else {
        updateContact.run(timestamp, contact.phone);
      }

      const callId = `seed-${i}-${ts.getTime()}`;
      insertCall.run(
        callId,
        device.id,
        contact.phone,
        contact.name,
        type,
        duration,
        timestamp,
        isFirst,
      );
    }
  });

  seedTx();
  // Mark as seeded so this never runs again, even if calls table is cleared later
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_seeded', '1')").run();
  logger.info("Demo data seeded successfully");
}
