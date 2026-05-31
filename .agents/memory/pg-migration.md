---
name: SQLite to PostgreSQL migration
description: Callyzer API server migrated from better-sqlite3 (synchronous) to pg Pool (async). Key gotchas and patterns.
---

## Rule
The API server uses PostgreSQL via `pg` Pool. Never use better-sqlite3 or synchronous DB calls.

**Why:** SQLite file on production container filesystem is ephemeral — resets on every redeploy, deleting all user data.

## How to apply

### Key helpers in `database.ts`
- `queryOne<T>(sql, params)` — returns first row or undefined
- `queryAll<T>(sql, params)` — returns all rows
- `queryRun(sql, params)` — returns rowCount
- `queryInsert(sql, params)` — SQL must end with `RETURNING id`, returns the new id
- `transaction(async client => { ... })` — wraps in BEGIN/COMMIT/ROLLBACK
- `getSetting(key)` / `setSetting(key, value)` — async, use await

### PostgreSQL-specific gotchas
1. `COUNT(*)`/`COUNT(*)::int` — pg returns bigint as **string**. Always cast: `COUNT(*)::int` or use `parseInt()`.
2. Placeholders: `$1, $2, ...` (not `?`)
3. `INSERT ... ON CONFLICT DO NOTHING` replaces `INSERT OR IGNORE`
4. `INSERT ... ON CONFLICT DO UPDATE SET ...` replaces `INSERT OR REPLACE`
5. `RETURNING id` replaces `lastInsertRowid`
6. `rowCount > 0` replaces `result.changes > 0`
7. `strftime('%H', col)` → `EXTRACT(HOUR FROM col::timestamptz)::int`
8. `datetime('now')` → `NOW()::text` (timestamps stored as TEXT strings)
9. `= ANY($1::int[])` for variable-length IN clause with array param

### Data migration
- SQLite DB was at `/home/runner/workspace/data/calls.db`
- Migrated 70 calls, 20 contacts, 2 devices, 3 settings to PostgreSQL in May 2026
- `demo_seeded` flag in settings table prevents re-seeding on initDb()

### Schema location
- Created via Replit's `executeSql` tool (not migrations files)
- Tables: devices, contacts, calls, settings, call_analysis
- Partial unique index: `CREATE UNIQUE INDEX idx_analysis_call_id_unique ON call_analysis(call_id) WHERE call_id IS NOT NULL`
