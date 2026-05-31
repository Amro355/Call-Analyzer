import { Router, type IRouter } from "express";
import { queryAll } from "../lib/database";
import { GetDevicesResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/devices", async (_req, res): Promise<void> => {
  const devices = await queryAll(
    `SELECT d.*,
            (SELECT COUNT(*)::int FROM calls WHERE device_id = d.device_id) as call_count
     FROM devices d
     ORDER BY d.last_sync DESC`,
  );

  res.json(GetDevicesResponse.parse(devices));
});

export default router;
