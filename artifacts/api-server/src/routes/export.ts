import { Router, type IRouter } from "express";
import { getDb, getSetting } from "../lib/database";
import { ExportToSheetsResponse, GetCallsQueryParams } from "@workspace/api-zod";
import { exportAllCallsToSheet } from "../lib/sheets";

const router: IRouter = Router();

router.get("/export/csv", async (req, res): Promise<void> => {
  const params = GetCallsQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const { type, device_id, date_from, date_to, search, first_only } = params.data;

  const db = getDb();

  const conditions: string[] = [];
  const args: (string | number | boolean)[] = [];

  if (type) {
    conditions.push("c.type = ?");
    args.push(type);
  }
  if (device_id) {
    conditions.push("c.device_id = ?");
    args.push(device_id);
  }
  if (date_from) {
    conditions.push("c.timestamp >= ?");
    args.push(date_from);
  }
  if (date_to) {
    const normalizedTo = date_to.length === 10 ? `${date_to}T23:59:59.999Z` : date_to;
    conditions.push("c.timestamp <= ?");
    args.push(normalizedTo);
  }
  if (search) {
    conditions.push("(c.phone LIKE ? OR c.caller_name LIKE ?)");
    args.push(`%${search}%`, `%${search}%`);
  }
  if (first_only) {
    conditions.push("c.is_first_call = 1");
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const calls = db
    .prepare(
      `SELECT c.*, d.device_name, d.owner_name
       FROM calls c
       LEFT JOIN devices d ON c.device_id = d.device_id
       ${where}
       ORDER BY c.timestamp DESC`,
    )
    .all(...args) as Array<Record<string, unknown>>;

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

router.get("/export/new-callers-csv", async (req, res): Promise<void> => {
  const db = getDb();

  const conditions: string[] = ["c.is_first_call = 1"];
  const args: (string | number | boolean)[] = [];

  const { device_id, date_from, date_to } = req.query as Record<string, string>;

  if (device_id) {
    conditions.push("c.device_id = ?");
    args.push(device_id);
  }
  if (date_from) {
    conditions.push("c.timestamp >= ?");
    args.push(date_from);
  }
  if (date_to) {
    const normalizedTo = date_to.length === 10 ? `${date_to}T23:59:59.999Z` : date_to;
    conditions.push("c.timestamp <= ?");
    args.push(normalizedTo);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;

  const calls = db
    .prepare(
      `SELECT c.phone, c.timestamp, c.duration,
              ca.summary as analysis_summary,
              ca.customer_evaluation as analysis_customer_evaluation
       FROM calls c
       LEFT JOIN (
         SELECT * FROM call_analysis
         WHERE id IN (SELECT MAX(id) FROM call_analysis GROUP BY call_id)
       ) ca ON ca.call_id = c.call_id
       ${where}
       ORDER BY c.timestamp DESC`,
    )
    .all(...args) as Array<Record<string, unknown>>;

  const evalMap: Record<string, string> = {
    "مهتم": "مهتم",
    "غير_مهتم": "غير مهتم",
    "يحتاج_متابعة": "يحتاج متابعة",
  };

  const headers = ["الرقم", "الوقت", "المدة (ثانية)", "الملخص", "التقييم"];

  const rows = calls.map((c) => [
    c.phone,
    c.timestamp,
    c.duration,
    c.analysis_summary ?? "",
    evalMap[c.analysis_customer_evaluation as string] ?? "",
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
    `attachment; filename="new-callers-${new Date().toISOString().split("T")[0]}.csv"`,
  );
  res.send("\uFEFF" + csv);
});

router.post("/export/sheets", async (req, res): Promise<void> => {
  const result = await exportAllCallsToSheet();
  res.json(ExportToSheetsResponse.parse(result));
});

router.get("/export/sheets-status", (req, res): void => {
  const toUrl = (id: string | null) =>
    id ? `https://docs.google.com/spreadsheets/d/${id}` : null;

  const callsId = getSetting("sheets_spreadsheet_id");
  const contactsId = getSetting("sheets_contacts_id");
  const newCustomersId = getSetting("sheets_new_customers_id");

  const callsUrl = toUrl(callsId);
  const contactsUrl = toUrl(contactsId);
  const newCustomersUrl = toUrl(newCustomersId);

  res.json({
    connected: !!(callsId || contactsId || newCustomersId),
    spreadsheetUrl: callsUrl,
    contactsUrl,
    callsUrl,
    newCustomersUrl,
  });
});

export default router;
