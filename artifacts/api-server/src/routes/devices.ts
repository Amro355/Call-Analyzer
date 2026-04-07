import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
import { GetDevicesResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/devices", async (_req, res): Promise<void> => {
  const db = getDb();

  const devices = db
    .prepare(
      `SELECT d.*,
              (SELECT COUNT(*) FROM calls WHERE device_id = d.device_id) as call_count
       FROM devices d
       ORDER BY d.last_sync DESC`,
    )
    .all();

  res.json(GetDevicesResponse.parse(devices));
});

export default router;
