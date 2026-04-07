import { Router, type IRouter } from "express";
import healthRouter from "./health";
import syncRouter from "./sync";
import dashboardRouter from "./dashboard";
import callsRouter from "./calls";
import contactsRouter from "./contacts";
import analyticsRouter from "./analytics";
import devicesRouter from "./devices";
import exportRouter from "./export";

const router: IRouter = Router();

router.use(healthRouter);
router.use(syncRouter);
router.use(dashboardRouter);
router.use(callsRouter);
router.use(contactsRouter);
router.use(analyticsRouter);
router.use(devicesRouter);
router.use(exportRouter);

export default router;
