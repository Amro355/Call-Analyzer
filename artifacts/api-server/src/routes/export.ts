import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
import { ExportToSheetsResponse } from "@workspace/api-zod";
import { exportAllCallsToSheet } from "../lib/sheets";

const router: IRouter = Router();

router.get("/export/csv", async (_req, res): Promise<void> => {
  const db = getDb();

  const calls = db
    .prepare(
      `SELECT c.*, d.device_name, d.owner_name
       FROM calls c
       LEFT JOIN devices d ON c.device_id = d.device_id
       ORDER BY c.timestamp DESC`,
    )
    .all() as Array<Record<string, unknown>>;

  const headers = [
    "الوقت",
    "الرقم",
    "الاسم",
    "النوع",
    "المدة (ثانية)",
    "الجهاز",
    "المالك",
    "متصل جديد",
  ];

  const typeMap: Record<string, string> = {
    INCOMING: "واردة",
    OUTGOING: "صادرة",
    MISSED: "فائتة",
    REJECTED: "مرفوضة",
  };

  const rows = calls.map((c) => [
    c.timestamp,
    c.phone,
    c.caller_name ?? "",
    typeMap[c.type as string] ?? c.type,
    c.duration,
    c.device_name ?? "",
    c.owner_name ?? "",
    c.is_first_call ? "نعم" : "لا",
  ]);

  const csv = [headers, ...rows]
    .map((row) =>
      row
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(","),
    )
    .join("\n");

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="callyzer-export-${new Date().toISOString().split("T")[0]}.csv"`,
  );
  res.send("\uFEFF" + csv); // BOM for Excel UTF-8
});

router.post("/export/sheets", async (req, res): Promise<void> => {
  const result = await exportAllCallsToSheet();
  res.json(ExportToSheetsResponse.parse(result));
});

export default router;
