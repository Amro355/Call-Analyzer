import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
import {
  GetHourlyAnalyticsResponse,
  GetDailyAnalyticsResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/analytics/hourly", async (_req, res): Promise<void> => {
  const db = getDb();

  const rows = db
    .prepare(
      `SELECT CAST(strftime('%H', timestamp) AS INTEGER) as hour, COUNT(*) as count
       FROM calls
       GROUP BY hour
       ORDER BY hour`,
    )
    .all() as Array<{ hour: number; count: number }>;

  // Fill in missing hours with 0
  const hourMap = new Map<number, number>();
  for (const row of rows) {
    hourMap.set(row.hour, row.count);
  }

  const result = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    count: hourMap.get(h) ?? 0,
  }));

  res.json(GetHourlyAnalyticsResponse.parse(result));
});

router.get("/analytics/daily", async (_req, res): Promise<void> => {
  const db = getDb();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const result = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dEnd = new Date(d);
    dEnd.setDate(dEnd.getDate() + 1);
    const dateStr = d.toISOString().split("T")[0];

    const rows = db
      .prepare(
        `SELECT type, COUNT(*) as count,
                SUM(CASE WHEN is_first_call = 1 THEN 1 ELSE 0 END) as new_count
         FROM calls
         WHERE timestamp >= ? AND timestamp < ?
         GROUP BY type`,
      )
      .all(d.toISOString(), dEnd.toISOString()) as Array<{
      type: string;
      count: number;
      new_count: number;
    }>;

    const day = {
      date: dateStr,
      incoming: 0,
      outgoing: 0,
      missed: 0,
      rejected: 0,
      newCallers: 0,
      returningCallers: 0,
    };
    for (const row of rows) {
      if (row.type === "INCOMING") day.incoming = row.count;
      else if (row.type === "OUTGOING") day.outgoing = row.count;
      else if (row.type === "MISSED") day.missed = row.count;
      else if (row.type === "REJECTED") day.rejected = row.count;
      day.newCallers += row.new_count;
      day.returningCallers += row.count - row.new_count;
    }
    result.push(day);
  }

  res.json(GetDailyAnalyticsResponse.parse(result));
});

export default router;
