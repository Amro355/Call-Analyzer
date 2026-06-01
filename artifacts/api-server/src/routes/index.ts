import { Router, type IRouter } from "express";
import healthRouter from "./health";
import syncRouter from "./sync";
import dashboardRouter from "./dashboard";
import callsRouter from "./calls";
import contactsRouter from "./contacts";
import analyticsRouter from "./analytics";
import devicesRouter from "./devices";
import exportRouter from "./export";
import analysisRouter from "./analysis";
import adminRouter from "./admin";

const router: IRouter = Router();

router.use(healthRouter);
router.use(syncRouter);
router.use(dashboardRouter);
router.use(callsRouter);
router.use(contactsRouter);
router.use(analyticsRouter);
router.use(devicesRouter);
router.use(exportRouter);
router.use(analysisRouter);
router.use(adminRouter);

export default router;
