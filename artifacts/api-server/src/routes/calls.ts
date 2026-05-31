import { Router, type IRouter } from "express";
import { queryOne, queryAll } from "../lib/database";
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

  const { type, device_id, date_from, date_to, search, first_only, analysis_status, page = 1, limit = 25 } =
    params.data;

  const conditions: string[] = [];
  const args: unknown[] = [];
  let idx = 1;

  if (type) {
    conditions.push(`c.type = $${idx++}`);
    args.push(type);
  }
  if (device_id) {
    conditions.push(`c.device_id = $${idx++}`);
    args.push(device_id);
  }
  if (date_from) {
    conditions.push(`c.timestamp >= $${idx++}`);
    args.push(date_from);
  }
  if (date_to) {
    const normalizedTo = date_to.length === 10 ? `${date_to}T23:59:59.999Z` : date_to;
    conditions.push(`c.timestamp <= $${idx++}`);
    args.push(normalizedTo);
  }
  if (search) {
    conditions.push(`(c.phone LIKE $${idx} OR c.caller_name LIKE $${idx + 1})`);
    args.push(`%${search}%`, `%${search}%`);
    idx += 2;
  }
  if (first_only) {
    conditions.push("c.is_first_call = 1");
  }
  if (analysis_status) {
    conditions.push(
      `(SELECT status FROM call_analysis WHERE call_id = c.call_id ORDER BY id DESC LIMIT 1) = $${idx++}`,
    );
    args.push(analysis_status);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countRow = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM calls c ${where}`,
    args,
  );
  const total = parseInt(countRow?.count ?? "0", 10);

  const safeLimit = Math.min(limit ?? 25, 100);
  const safePage = Math.max(page ?? 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const calls = await queryAll(
    `SELECT c.*,
            ca.id as analysis_id,
            ca.summary as analysis_summary,
            ca.sentiment as analysis_sentiment,
            ca.transcription as analysis_transcript,
            ca.customer_evaluation as analysis_customer_evaluation,
            ca.status as analysis_status,
            ca.error_message as analysis_error_message
     FROM calls c
     LEFT JOIN (
       SELECT * FROM call_analysis
       WHERE id IN (SELECT MAX(id) FROM call_analysis GROUP BY call_id)
     ) ca ON ca.call_id = c.call_id
     ${where} ORDER BY c.timestamp DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...args, safeLimit, offset],
  );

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
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString();

  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString();

  const missedTodayRow = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED' AND timestamp >= $1",
    [todayStr],
  );
  const missedToday = parseInt(missedTodayRow?.count ?? "0", 10);

  const missedWeekRow = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED' AND timestamp >= $1",
    [weekAgoStr],
  );
  const missedWeek = parseInt(missedWeekRow?.count ?? "0", 10);

  const totalWeekRow = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM calls WHERE timestamp >= $1",
    [weekAgoStr],
  );
  const totalWeek = parseInt(totalWeekRow?.count ?? "0", 10);

  const missRate = totalWeek > 0 ? Math.round((missedWeek / totalWeek) * 1000) / 10 : 0;

  const peakRow = await queryOne<{ hour: number; count: number }>(
    `SELECT EXTRACT(HOUR FROM timestamp::timestamptz)::int as hour, COUNT(*) as count
     FROM calls WHERE type = 'MISSED'
     GROUP BY hour ORDER BY count DESC LIMIT 1`,
  );
  const peakHour = peakRow?.hour ?? 0;

  const frequentMissed = await queryAll<{
    phone: string;
    name: string | null;
    count: number;
    lastAttempt: string;
    callbackDone: number;
  }>(
    `SELECT c.phone,
            COALESCE(ct.name, MAX(c.caller_name)) as name,
            COUNT(*) as count,
            MAX(c.timestamp) as "lastAttempt",
            COALESCE(ct.callback_done, 0) as "callbackDone"
     FROM calls c
     LEFT JOIN contacts ct ON ct.phone = c.phone
     WHERE c.type = 'MISSED'
     GROUP BY c.phone, ct.name, ct.callback_done
     ORDER BY count DESC
     LIMIT 20`,
  );

  const hourlyMissed = await queryAll<{ hour: number; count: number }>(
    `SELECT EXTRACT(HOUR FROM timestamp::timestamptz)::int as hour, COUNT(*) as count
     FROM calls WHERE type = 'MISSED'
     GROUP BY hour
     ORDER BY hour`,
  );

  res.json(
    GetMissedCallsResponse.parse({
      stats: { today: missedToday, week: missedWeek, missRate, peakHour },
      frequentMissed,
      hourlyMissed,
    }),
  );
});

export default router;
