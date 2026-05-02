import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
import {
  GetCallsResponse,
  GetMissedCallsResponse,
  GetCallsQueryParams,
} from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/calls", async (req, res): Promise<void> => {
  const params = GetCallsQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const { type, device_id, date_from, date_to, search, first_only, page = 1, limit = 25 } =
    params.data;

  const db = getDb();

  const conditions: string[] = [];
  const args: (string | number | boolean)[] = [];

  if (type) {
    conditions.push("type = ?");
    args.push(type);
  }
  if (device_id) {
    conditions.push("device_id = ?");
    args.push(device_id);
  }
  if (date_from) {
    conditions.push("timestamp >= ?");
    args.push(date_from);
  }
  if (date_to) {
    const normalizedTo = date_to.length === 10 ? `${date_to}T23:59:59.999Z` : date_to;
    conditions.push("timestamp <= ?");
    args.push(normalizedTo);
  }
  if (search) {
    conditions.push("(phone LIKE ? OR caller_name LIKE ?)");
    args.push(`%${search}%`, `%${search}%`);
  }
  if (first_only) {
    conditions.push("is_first_call = 1");
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const total = (
    db
      .prepare(`SELECT COUNT(*) as count FROM calls ${where}`)
      .get(...args) as { count: number }
  ).count;

  const safeLimit = Math.min(limit ?? 25, 100);
  const safePage = Math.max(page ?? 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const calls = db
    .prepare(
      `SELECT * FROM calls ${where} ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, safeLimit, offset);

  res.json(
    GetCallsResponse.parse({
      calls,
      total,
      page: safePage,
      limit: safeLimit,
    }),
  );
});

router.get("/calls/missed", async (_req, res): Promise<void> => {
  const db = getDb();

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString();

  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString();

  // Stats
  const missedToday = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED' AND timestamp >= ?",
      )
      .get(todayStr) as { count: number }
  ).count;

  const missedWeek = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED' AND timestamp >= ?",
      )
      .get(weekAgoStr) as { count: number }
  ).count;

  const totalWeek = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE timestamp >= ?",
      )
      .get(weekAgoStr) as { count: number }
  ).count;

  const missRate =
    totalWeek > 0 ? Math.round((missedWeek / totalWeek) * 1000) / 10 : 0;

  // Peak hour for missed calls
  const peakRow = db
    .prepare(
      `SELECT CAST(strftime('%H', timestamp) AS INTEGER) as hour, COUNT(*) as count
       FROM calls WHERE type = 'MISSED'
       GROUP BY hour ORDER BY count DESC LIMIT 1`,
    )
    .get() as { hour: number; count: number } | undefined;

  const peakHour = peakRow?.hour ?? 0;

  // Frequent missed callers (joined with contacts to get callback_done status)
  const frequentMissed = db
    .prepare(
      `SELECT c.phone,
              COALESCE(ct.name, MAX(c.caller_name)) as name,
              COUNT(*) as count,
              MAX(c.timestamp) as lastAttempt,
              COALESCE(ct.callback_done, 0) as callbackDone
       FROM calls c
       LEFT JOIN contacts ct ON ct.phone = c.phone
       WHERE c.type = 'MISSED'
       GROUP BY c.phone
       ORDER BY count DESC
       LIMIT 20`,
    )
    .all() as Array<{
    phone: string;
    name: string | null;
    count: number;
    lastAttempt: string;
    callbackDone: number;
  }>;

  // Hourly distribution of missed calls
  const hourlyMissed = db
    .prepare(
      `SELECT CAST(strftime('%H', timestamp) AS INTEGER) as hour, COUNT(*) as count
       FROM calls WHERE type = 'MISSED'
       GROUP BY hour
       ORDER BY hour`,
    )
    .all() as Array<{ hour: number; count: number }>;

  res.json(
    GetMissedCallsResponse.parse({
      stats: { today: missedToday, week: missedWeek, missRate, peakHour },
      frequentMissed,
      hourlyMissed,
    }),
  );
});

export default router;
