import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
import { GetDashboardResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/dashboard", async (req, res): Promise<void> => {
  const db = getDb();

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString();

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = yesterday.toISOString();

  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString();

  // Total calls today
  const totalCallsToday = (
    db
      .prepare("SELECT COUNT(*) as count FROM calls WHERE timestamp >= ?")
      .get(todayStr) as { count: number }
  ).count;

  // Total calls yesterday
  const totalCallsYesterday = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE timestamp >= ? AND timestamp < ?",
      )
      .get(yesterdayStr, todayStr) as { count: number }
  ).count;

  // Missed calls today
  const missedCallsToday = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED' AND timestamp >= ?",
      )
      .get(todayStr) as { count: number }
  ).count;

  // Missed calls total
  const missedCallsTotal = (
    db
      .prepare("SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED'")
      .get() as { count: number }
  ).count;

  // New callers today (since midnight)
  const newCallersToday = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE is_first_call = 1 AND timestamp >= ?",
      )
      .get(todayStr) as { count: number }
  ).count;

  // New callers in the last 24 hours (rolling window)
  const last24hStr = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const newCallersLast24h = (
    db
      .prepare(
        "SELECT COUNT(*) as count FROM calls WHERE is_first_call = 1 AND timestamp >= ?",
      )
      .get(last24hStr) as { count: number }
  ).count;

  // Average call duration (non-missed, non-rejected)
  const avgRow = db
    .prepare(
      "SELECT AVG(duration) as avg FROM calls WHERE type IN ('INCOMING','OUTGOING') AND duration > 0",
    )
    .get() as { avg: number | null };
  const avgDuration = Math.round((avgRow.avg ?? 0) * 10) / 10;

  // New callers list today
  const newCallersList = db
    .prepare(
      "SELECT DISTINCT phone, caller_name as name FROM calls WHERE is_first_call = 1 AND timestamp >= ? LIMIT 10",
    )
    .all(todayStr) as Array<{ phone: string; name: string | null }>;

  // Recent 10 calls with analysis data
  const recentCalls = db
    .prepare(
      `SELECT c.*,
              ca.id as analysis_id,
              ca.summary as analysis_summary,
              ca.sentiment as analysis_sentiment,
              ca.transcription as analysis_transcript,
              ca.customer_evaluation as analysis_customer_evaluation
       FROM calls c
       LEFT JOIN call_analysis ca ON ca.call_id = c.call_id
       ORDER BY c.timestamp DESC LIMIT 10`,
    )
    .all();

  // Call type distribution
  const distRows = db
    .prepare(
      "SELECT type, COUNT(*) as count FROM calls GROUP BY type",
    )
    .all() as Array<{ type: string; count: number }>;

  const callTypeDistribution = { incoming: 0, outgoing: 0, missed: 0, rejected: 0 };
  for (const row of distRows) {
    if (row.type === "INCOMING") callTypeDistribution.incoming = row.count;
    else if (row.type === "OUTGOING") callTypeDistribution.outgoing = row.count;
    else if (row.type === "MISSED") callTypeDistribution.missed = row.count;
    else if (row.type === "REJECTED") callTypeDistribution.rejected = row.count;
  }

  // Daily trend (last 7 days)
  const dailyTrend = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dEnd = new Date(d);
    dEnd.setDate(dEnd.getDate() + 1);
    const dateStr = d.toISOString().split("T")[0];

    const rows = db
      .prepare(
        `SELECT type, COUNT(*) as count FROM calls
         WHERE timestamp >= ? AND timestamp < ?
         GROUP BY type`,
      )
      .all(d.toISOString(), dEnd.toISOString()) as Array<{
      type: string;
      count: number;
    }>;

    const day = {
      date: dateStr,
      incoming: 0,
      outgoing: 0,
      missed: 0,
      rejected: 0,
    };
    for (const row of rows) {
      if (row.type === "INCOMING") day.incoming = row.count;
      else if (row.type === "OUTGOING") day.outgoing = row.count;
      else if (row.type === "MISSED") day.missed = row.count;
      else if (row.type === "REJECTED") day.rejected = row.count;
    }
    dailyTrend.push(day);
  }

  res.json(
    GetDashboardResponse.parse({
      totalCallsToday,
      totalCallsYesterday,
      missedCallsToday,
      missedCallsTotal,
      newCallersToday,
      newCallersLast24h,
      avgDuration,
      newCallersList,
      recentCalls,
      callTypeDistribution,
      dailyTrend,
    }),
  );
});

export default router;
