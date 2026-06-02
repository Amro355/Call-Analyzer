import { Router, type IRouter } from "express";
import { recomputeFirstCalls, getSetting, setSetting } from "../lib/database";

const router: IRouter = Router();

router.post("/admin/recompute-first-calls", async (req, res): Promise<void> => {
  const { updated, total } = await recomputeFirstCalls();

  await Promise.all([
    setSetting("recompute_last_run_at", new Date().toISOString()),
    setSetting("recompute_last_updated", String(updated)),
  ]);

  res.json({ updated, total });
});

/**
 * Schedule a recompute to run automatically on the next server restart.
 * Sets the `recompute_first_calls_pending` flag in the settings table.
 * initDb() checks this flag on startup and clears it after a successful run.
 */
router.post("/admin/schedule-recompute", async (req, res): Promise<void> => {
  await setSetting("recompute_first_calls_pending", "true");
  res.json({ scheduled: true });
});

router.get("/admin/recompute-status", async (_req, res): Promise<void> => {
  const [lastRunAt, lastUpdatedRaw] = await Promise.all([
    getSetting("recompute_last_run_at"),
    getSetting("recompute_last_updated"),
  ]);
  res.json({
    lastRunAt: lastRunAt ?? null,
    lastUpdatedCount: lastUpdatedRaw != null ? Number(lastUpdatedRaw) : null,
  });
});

export default router;
