import { Router, type IRouter } from "express";
import { queryAll } from "../lib/database";
import {
  GetHourlyAnalyticsResponse,
  GetDailyAnalyticsResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/analytics/hourly", async (_req, res): Promise<void> => {
  const rows = await queryAll<{ hour: number; count: string }>(
    `SELECT EXTRACT(HOUR FROM timestamp::timestamptz)::int as hour, COUNT(*) as count
     FROM calls
     GROUP BY hour
     ORDER BY hour`,
  );

  const hourMap = new Map<number, number>();
  for (const row of rows) {
    hourMap.set(row.hour, parseInt(row.count as unknown as string, 10));
  }

  const result = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    count: hourMap.get(h) ?? 0,
  }));

  res.json(GetHourlyAnalyticsResponse.parse(result));
});

router.get("/analytics/daily", async (_req, res): Promise<void> => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const result = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dEnd = new Date(d);
    dEnd.setDate(dEnd.getDate() + 1);
    const dateStr = d.toISOString().split("T")[0];

    const rows = await queryAll<{
      type: string;
      count: string;
      new_count: string;
    }>(
      `SELECT type, COUNT(*) as count,
              SUM(CASE WHEN is_first_call = 1 THEN 1 ELSE 0 END) as new_count
       FROM calls
       WHERE timestamp >= $1 AND timestamp < $2
       GROUP BY type`,
      [d.toISOString(), dEnd.toISOString()],
    );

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
      const count = parseInt(row.count as unknown as string, 10);
      const newCount = parseInt(row.new_count as unknown as string, 10);
      if (row.type === "INCOMING") day.incoming = count;
      else if (row.type === "OUTGOING") day.outgoing = count;
      else if (row.type === "MISSED") day.missed = count;
      else if (row.type === "REJECTED") day.rejected = count;
      day.newCallers += newCount;
      day.returningCallers += count - newCount;
    }
    result.push(day);
  }

  res.json(GetDailyAnalyticsResponse.parse(result));
});

export default router;
