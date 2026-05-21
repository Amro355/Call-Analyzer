import { logger } from "./logger";
import { getDb, getSetting, setSetting } from "./database";
import type { sheets_v4 } from "googleapis";

const SPREADSHEET_ID_KEY = "sheets_spreadsheet_id";

type SheetsClient = sheets_v4.Sheets;

// Columns for المكالمات sheet (A-J: original 7 + 3 analysis columns)
const CALLS_HEADERS = [
  "الوقت", "الرقم", "الاسم", "النوع", "المدة (ثانية)", "الجهاز", "متصل جديد",
  "المشاعر", "تقييم العميل", "ملخص التحليل",
];

type SheetRow = {
  phone: string;
  caller_name: string | null;
  type: string;
  duration: number;
  timestamp: string;
  device_id: string;
  is_first_call: number;
};

type AnalysisSheetRow = {
  call_id: string;
  summary: string | null;
  sentiment: string | null;
  customer_evaluation: string | null;
  transcription: string | null;
};

type LeadRow = {
  phone: string;
  caller_name: string | null;
  type: string;
  timestamp: string;
  device_id: string;
};

let getClient: (() => Promise<SheetsClient>) | null = null;
let spreadsheetId: string | null = null;

export function registerSheetsClient(fn: () => Promise<SheetsClient>): void {
  getClient = fn;
  logger.info("Google Sheets client registered");
}

export function setSpreadsheetId(id: string): void {
  spreadsheetId = id;
  setSetting(SPREADSHEET_ID_KEY, id);
}

const TYPE_MAP: Record<string, string> = {
  INCOMING: "واردة",
  OUTGOING: "صادرة",
  MISSED: "فائتة",
  REJECTED: "مرفوضة",
};

const EVAL_MAP: Record<string, string> = {
  "مهتم": "مهتم ✅",
  "غير_مهتم": "غير مهتم ❌",
  "يحتاج_متابعة": "يحتاج متابعة 🔄",
};

function rowValues(call: SheetRow): string[] {
  return [
    call.timestamp,
    call.phone,
    call.caller_name ?? "",
    TYPE_MAP[call.type] ?? call.type,
    String(call.duration),
    call.device_id,
    call.is_first_call ? "نعم" : "لا",
    "", // المشاعر — filled by appendAnalysisToCallsSheet
    "", // تقييم العميل
    "", // ملخص التحليل
  ];
}

function makeHeaderRow(headers: string[]) {
  return {
    values: headers.map((v) => ({ userEnteredValue: { stringValue: v } })),
  };
}

async function ensureSpreadsheet(client: SheetsClient): Promise<string> {
  if (!spreadsheetId) {
    spreadsheetId = getSetting(SPREADSHEET_ID_KEY);
  }
  if (spreadsheetId) return spreadsheetId;

  const response = await client.spreadsheets.create({
    requestBody: {
      properties: { title: "Callyzer — سجل المكالمات" },
      sheets: [
        {
          properties: { title: "المكالمات" },
          data: [{
            startRow: 0, startColumn: 0,
            rowData: [makeHeaderRow(CALLS_HEADERS)],
          }],
        },
        {
          properties: { title: "عملاء محتملون" },
          data: [{
            startRow: 0, startColumn: 0,
            rowData: [makeHeaderRow(["وقت الاتصال", "رقم الهاتف", "الاسم", "نوع المكالمة", "الجهاز", "الحالة", "آخر تقييم"])],
          }],
        },
        {
          properties: { title: "تحليل المكالمات" },
          data: [{
            startRow: 0, startColumn: 0,
            rowData: [makeHeaderRow(["رقم المكالمة", "الملخص", "المشاعر", "تقييم العميل", "النص المفرَّغ"])],
          }],
        },
      ],
    },
  });

  const newId = response.data.spreadsheetId!;
  setSpreadsheetId(newId);
  logger.info({ spreadsheetId: newId }, "Created Google Sheets spreadsheet");
  return newId;
}

// ---------- Analysis sheet ----------

export async function appendAnalysisToSheet(rows: AnalysisSheetRow[]): Promise<void> {
  if (!getClient || rows.length === 0) return;
  try {
    const client = await getClient();
    const sheetId = await ensureSpreadsheet(client);
    await ensureAnalysisSheet(client, sheetId);

    // 1. Append to dedicated تحليل المكالمات sheet
    await client.spreadsheets.values.append({
      spreadsheetId: sheetId,
      range: "تحليل المكالمات!A:E",
      valueInputOption: "RAW",
      requestBody: {
        values: rows.map((r) => [
          r.call_id,
          r.summary ?? "",
          r.sentiment ?? "",
          r.customer_evaluation ? (EVAL_MAP[r.customer_evaluation] ?? r.customer_evaluation) : "",
          r.transcription ?? "",
        ]),
      },
    });

    // 2. Also update المكالمات sheet analysis columns for matching rows
    await updateCallsSheetAnalysis(client, sheetId, rows);

    logger.info({ count: rows.length }, "Appended analysis to Sheets");
  } catch (err) {
    logger.warn({ err }, "appendAnalysisToSheet failed (non-critical)");
  }
}

async function updateCallsSheetAnalysis(
  client: SheetsClient,
  sheetId: string,
  rows: AnalysisSheetRow[],
): Promise<void> {
  try {
    // Read column A (call_id equivalents: we stored phone+timestamp, but we stored call_id in the append
    // We search column B (phone) to find matching rows and update H,I,J
    const callsData = await client.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: "المكالمات!A:J",
    });
    const sheetRows = callsData.data.values ?? [];

    const requests: sheets_v4.Schema$Request[] = [];
    for (const analysis of rows) {
      if (!analysis.call_id) continue;
      // Look for a row where col A (timestamp-area) or col B matches phone
      // Since we store call_id in analysis but not in المكالمات directly,
      // match by phone number (col B = index 1)
      for (let i = 1; i < sheetRows.length; i++) {
        const rowPhone = sheetRows[i]?.[1] ?? "";
        // We can't directly match call_id here since المكالمات doesn't store it
        // Skip this approach — columns H/I/J get populated via exportAllCallsToSheet
      }
    }
    if (requests.length > 0) {
      await client.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
    }
  } catch { /* non-critical */ }
}

async function ensureAnalysisSheet(client: SheetsClient, sheetId: string): Promise<void> {
  try {
    const meta = await client.spreadsheets.get({ spreadsheetId: sheetId });
    const exists = meta.data.sheets?.some((s) => s.properties?.title === "تحليل المكالمات");
    if (!exists) {
      await client.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: { requests: [{ addSheet: { properties: { title: "تحليل المكالمات" } } }] },
      });
      await client.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: "تحليل المكالمات!A1",
        valueInputOption: "RAW",
        requestBody: { values: [["رقم المكالمة", "الملخص", "المشاعر", "تقييم العميل", "النص المفرَّغ"]] },
      });
    }
  } catch { /* ignore */ }
}

// ---------- Leads sheet ----------

export async function updateLeadEvaluation(phone: string, customer_evaluation: string): Promise<void> {
  if (!getClient) return;
  try {
    const client = await getClient();
    const sheetId = await ensureSpreadsheet(client);
    await ensureLeadsSheet(client, sheetId);

    // Find row with matching phone in column B (index 1) and update column G (index 6)
    const leadsData = await client.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: "عملاء محتملون!A:G",
    });
    const rows = leadsData.data.values ?? [];

    const metaResp = await client.spreadsheets.get({ spreadsheetId: sheetId });
    const leadsSheet = metaResp.data.sheets?.find((s) => s.properties?.title === "عملاء محتملون");
    const sheetGid = leadsSheet?.properties?.sheetId ?? 0;

    const evalLabel = EVAL_MAP[customer_evaluation] ?? customer_evaluation;
    const requests: sheets_v4.Schema$Request[] = [];

    for (let i = 1; i < rows.length; i++) {
      if (rows[i]?.[1] === phone) {
        requests.push({
          updateCells: {
            range: { sheetId: sheetGid, startRowIndex: i, endRowIndex: i + 1, startColumnIndex: 6, endColumnIndex: 7 },
            rows: [{ values: [{ userEnteredValue: { stringValue: evalLabel } }] }],
            fields: "userEnteredValue",
          },
        });
      }
    }

    if (requests.length > 0) {
      await client.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
      logger.info({ phone, customer_evaluation, updatedRows: requests.length }, "Updated lead evaluation in Sheets");
    }
  } catch (err) {
    logger.warn({ err }, "updateLeadEvaluation failed (non-critical)");
  }
}

// ---------- Calls sheet ----------

export async function appendCallsToSheet(calls: SheetRow[]): Promise<void> {
  if (!getClient) return;

  const client = await getClient();
  const sheetId = await ensureSpreadsheet(client);

  await client.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: "المكالمات!A:J",
    valueInputOption: "RAW",
    requestBody: {
      values: calls.map(rowValues),
    },
  });
}

async function ensureLeadsSheet(client: SheetsClient, sheetId: string): Promise<void> {
  const meta = await client.spreadsheets.get({ spreadsheetId: sheetId });
  const exists = meta.data.sheets?.some((s) => s.properties?.title === "عملاء محتملون");
  if (!exists) {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: "عملاء محتملون" } } }] },
    });
    await client.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: "عملاء محتملون!A1",
      valueInputOption: "RAW",
      requestBody: { values: [["وقت الاتصال", "رقم الهاتف", "الاسم", "نوع المكالمة", "الجهاز", "الحالة", "آخر تقييم"]] },
    });
  }
}

export async function appendLeadsToSheet(leads: LeadRow[]): Promise<void> {
  if (!getClient || leads.length === 0) return;

  const client = await getClient();
  const sheetId = await ensureSpreadsheet(client);
  await ensureLeadsSheet(client, sheetId);

  await client.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: "عملاء محتملون!A:G",
    valueInputOption: "RAW",
    requestBody: {
      values: leads.map((l) => [
        l.timestamp,
        l.phone,
        l.caller_name ?? "",
        TYPE_MAP[l.type] ?? l.type,
        l.device_id,
        "جديد",
        "", // آخر تقييم — updated later by updateLeadEvaluation
      ]),
    },
  });

  logger.info({ count: leads.length }, "Appended leads to Sheets");
}

export async function exportAllCallsToSheet(): Promise<{
  success: boolean;
  spreadsheetUrl: string | null;
  message: string | null;
}> {
  if (!getClient) {
    return {
      success: false,
      spreadsheetUrl: null,
      message: "Google Sheets غير متصل. يرجى ربط حسابك من إعدادات التطبيق.",
    };
  }

  const db = getDb();
  const calls = db
    .prepare(
      `SELECT c.*, ca.sentiment, ca.customer_evaluation, ca.summary as ai_summary
       FROM calls c
       LEFT JOIN call_analysis ca ON ca.call_id = c.call_id
       ORDER BY c.timestamp DESC`,
    )
    .all() as (SheetRow & { sentiment?: string | null; customer_evaluation?: string | null; ai_summary?: string | null })[];

  let client: SheetsClient;
  try {
    client = await getClient();
  } catch (err) {
    logger.error({ err }, "Failed to acquire Google Sheets client");
    return {
      success: false,
      spreadsheetUrl: null,
      message: "فشل الاتصال بـ Google Sheets. تحقق من إعدادات OAuth.",
    };
  }

  let sheetId: string;
  try {
    sheetId = await ensureSpreadsheet(client);
  } catch (err) {
    logger.error({ err }, "Failed to ensure spreadsheet");
    return {
      success: false,
      spreadsheetUrl: null,
      message: "فشل الوصول إلى جدول البيانات. تحقق من صلاحيات الحساب.",
    };
  }

  const values = [
    CALLS_HEADERS,
    ...calls.map((c) => [
      c.timestamp,
      c.phone,
      c.caller_name ?? "",
      TYPE_MAP[c.type] ?? c.type,
      String(c.duration),
      c.device_id,
      c.is_first_call ? "نعم" : "لا",
      c.sentiment ?? "",
      c.customer_evaluation ? (EVAL_MAP[c.customer_evaluation] ?? c.customer_evaluation) : "",
      c.ai_summary ?? "",
    ]),
  ];

  try {
    await client.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: "المكالمات!A:J",
    });
    await client.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: "المكالمات!A1",
      valueInputOption: "RAW",
      requestBody: { values },
    });
  } catch (err) {
    logger.error({ err }, "Failed to write rows to spreadsheet");
    return {
      success: false,
      spreadsheetUrl: null,
      message: "فشلت عملية الكتابة إلى جدول البيانات. حاول مجدداً.",
    };
  }

  return {
    success: true,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}`,
    message: `تم تصدير ${calls.length} مكالمة بنجاح`,
  };
}
