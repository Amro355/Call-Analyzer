import { Router, type IRouter } from "express";
import { queryOne, queryAll } from "../lib/database";
import { GetDashboardResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/dashboard", async (req, res): Promise<void> => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString();

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = yesterday.toISOString();

  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString();

  const [
    totalTodayRow,
    totalYesterdayRow,
    missedTodayRow,
    missedTotalRow,
    newTodayRow,
    newLast24hRow,
    avgRow,
    newCallersList,
    recentCalls,
    distRows,
  ] = await Promise.all([
    queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM calls WHERE timestamp >= $1",
      [todayStr],
    ),
    queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM calls WHERE timestamp >= $1 AND timestamp < $2",
      [yesterdayStr, todayStr],
    ),
    queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED' AND timestamp >= $1",
      [todayStr],
    ),
    queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM calls WHERE type = 'MISSED'",
    ),
    queryOne<{ count: string }>(
      `SELECT COUNT(*) AS count FROM seen_callers sc
       LEFT JOIN contacts co ON co.phone = sc.phone
       WHERE sc.first_seen >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'
         AND co.name IS NULL`,
    ),
    queryOne<{ count: string }>(
      `SELECT COUNT(*) AS count FROM seen_callers sc
       LEFT JOIN contacts co ON co.phone = sc.phone
       WHERE sc.first_seen >= NOW() - INTERVAL '24 hours'
         AND co.name IS NULL`,
    ),
    queryOne<{ avg: string | null }>(
      "SELECT AVG(duration) as avg FROM calls WHERE type IN ('INCOMING','OUTGOING') AND duration > 0",
    ),
    queryAll<{ phone: string; name: string | null }>(
      `SELECT sc.phone, co.name
       FROM seen_callers sc
       LEFT JOIN contacts co ON co.phone = sc.phone
       WHERE sc.first_seen >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'
         AND co.name IS NULL
       ORDER BY sc.first_seen DESC
       LIMIT 10`,
    ),
    queryAll(
      `SELECT c.*,
              ca.id as analysis_id,
              ca.summary as analysis_summary,
              ca.sentiment as analysis_sentiment,
              ca.transcription as analysis_transcript,
              ca.customer_evaluation as analysis_customer_evaluation
       FROM calls c
       LEFT JOIN call_analysis ca ON ca.call_id = c.call_id
       ORDER BY c.timestamp DESC LIMIT 10`,
    ),
    queryAll<{ type: string; count: string }>(
      "SELECT type, COUNT(*) as count FROM calls GROUP BY type",
    ),
  ]);

  const totalCallsToday = parseInt(totalTodayRow?.count ?? "0", 10);
  const totalCallsYesterday = parseInt(totalYesterdayRow?.count ?? "0", 10);
  const missedCallsToday = parseInt(missedTodayRow?.count ?? "0", 10);
  const missedCallsTotal = parseInt(missedTotalRow?.count ?? "0", 10);
  const newCallersToday = parseInt(newTodayRow?.count ?? "0", 10);
  const newCallersLast24h = parseInt(newLast24hRow?.count ?? "0", 10);
  const avgDuration = Math.round((parseFloat(avgRow?.avg ?? "0") || 0) * 10) / 10;

  const callTypeDistribution = { incoming: 0, outgoing: 0, missed: 0, rejected: 0 };
  for (const row of distRows) {
    const c = parseInt(row.count as unknown as string, 10);
    if (row.type === "INCOMING") callTypeDistribution.incoming = c;
    else if (row.type === "OUTGOING") callTypeDistribution.outgoing = c;
    else if (row.type === "MISSED") callTypeDistribution.missed = c;
    else if (row.type === "REJECTED") callTypeDistribution.rejected = c;
  }

  // Daily trend (last 7 days)
  const dailyTrend = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dEnd = new Date(d);
    dEnd.setDate(dEnd.getDate() + 1);
    const dateStr = d.toISOString().split("T")[0];

    const rows = await queryAll<{ type: string; count: string }>(
      `SELECT type, COUNT(*) as count FROM calls
       WHERE timestamp >= $1 AND timestamp < $2
       GROUP BY type`,
      [d.toISOString(), dEnd.toISOString()],
    );

    const day = { date: dateStr, incoming: 0, outgoing: 0, missed: 0, rejected: 0 };
    for (const row of rows) {
      const c = parseInt(row.count as unknown as string, 10);
      if (row.type === "INCOMING") day.incoming = c;
      else if (row.type === "OUTGOING") day.outgoing = c;
      else if (row.type === "MISSED") day.missed = c;
      else if (row.type === "REJECTED") day.rejected = c;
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
