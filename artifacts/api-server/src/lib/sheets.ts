import { logger } from "./logger";
import { getDb, getSetting, setSetting } from "./database";
import type { sheets_v4 } from "googleapis";

const SPREADSHEET_ID_KEY = "sheets_spreadsheet_id";

type SheetsClient = sheets_v4.Sheets;

// المكالمات columns: A=call_id, B=الوقت, C=الرقم, D=الاسم, E=النوع,
//                    F=المدة, G=الجهاز, H=متصل جديد, I=المشاعر, J=تقييم العميل, K=ملخص التحليل
const CALLS_HEADERS = [
  "call_id", "الوقت", "الرقم", "الاسم", "النوع",
  "المدة (ثانية)", "الجهاز", "متصل جديد",
  "المشاعر", "تقييم العميل", "ملخص التحليل",
];

type SheetRow = {
  call_id?: string | null;
  phone: string;
  caller_name: string | null;
  type: string;
  duration: number;
  timestamp: string;
  device_id: string;
  is_first_call: number;
  sentiment?: string | null;
  customer_evaluation?: string | null;
  ai_summary?: string | null;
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
    call.call_id ?? "",
    call.timestamp,
    call.phone,
    call.caller_name ?? "",
    TYPE_MAP[call.type] ?? call.type,
    String(call.duration),
    call.device_id,
    call.is_first_call ? "نعم" : "لا",
    call.sentiment ?? "",
    call.customer_evaluation ? (EVAL_MAP[call.customer_evaluation] ?? call.customer_evaluation) : "",
    call.ai_summary ?? "",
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

// ---------- Migration: add missing columns to existing المكالمات sheet ----------

export async function migrateCallsSheetHeaders(client: SheetsClient, sheetId: string): Promise<void> {
  try {
    const resp = await client.spreadsheets.values.get({ spreadsheetId: sheetId, range: "المكالمات!1:1" });
    const existingHeaders: string[] = (resp.data.values?.[0] ?? []) as string[];

    const missing: Array<{ col: number; header: string }> = [];
    CALLS_HEADERS.forEach((h, i) => {
      if (existingHeaders[i] !== h) missing.push({ col: i, header: h });
    });

    if (missing.length === 0) return; // already up-to-date

    const metaResp = await client.spreadsheets.get({ spreadsheetId: sheetId });
    const callsSheet = metaResp.data.sheets?.find((s) => s.properties?.title === "المكالمات");
    const sheetGid = callsSheet?.properties?.sheetId ?? 0;

    // Write only the missing/mismatched header cells
    const requests = missing.map(({ col, header }) => ({
      updateCells: {
        range: { sheetId: sheetGid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: header } }] }],
        fields: "userEnteredValue",
      },
    }));

    await client.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
    logger.info({ migrated: missing.map((m) => m.header) }, "Migrated المكالمات sheet headers");
  } catch (err) {
    logger.warn({ err }, "migrateCallsSheetHeaders failed (non-critical)");
  }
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

    // 2. Update analysis columns (I/J/K) in المكالمات sheet by matching call_id in column A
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
    const callsData = await client.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: "المكالمات!A:K",
    });
    const sheetRows = callsData.data.values ?? [];

    const metaResp = await client.spreadsheets.get({ spreadsheetId: sheetId });
    const callsSheet = metaResp.data.sheets?.find((s) => s.properties?.title === "المكالمات");
    const sheetGid = callsSheet?.properties?.sheetId ?? 0;

    const requests: sheets_v4.Schema$Request[] = [];

    for (const analysis of rows) {
      if (!analysis.call_id) continue;
      // Column A (index 0) = call_id
      for (let i = 1; i < sheetRows.length; i++) {
        if (sheetRows[i]?.[0] === analysis.call_id) {
          requests.push({
            updateCells: {
              range: {
                sheetId: sheetGid,
                startRowIndex: i,
                endRowIndex: i + 1,
                startColumnIndex: 8,  // column I = المشاعر
                endColumnIndex: 11,   // columns I,J,K
              },
              rows: [{
                values: [
                  { userEnteredValue: { stringValue: analysis.sentiment ?? "" } },
                  { userEnteredValue: { stringValue: analysis.customer_evaluation ? (EVAL_MAP[analysis.customer_evaluation] ?? analysis.customer_evaluation) : "" } },
                  { userEnteredValue: { stringValue: analysis.summary ?? "" } },
                ],
              }],
              fields: "userEnteredValue",
            },
          });
          break;
        }
      }
    }

    if (requests.length > 0) {
      await client.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
      logger.info({ updatedRows: requests.length }, "Updated analysis columns in المكالمات sheet");
    }
  } catch (err) {
    logger.warn({ err }, "updateCallsSheetAnalysis failed (non-critical)");
  }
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
      // Column B (index 1) = phone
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

  // Migrate existing sheet headers if needed (add analysis columns I/J/K)
  await migrateCallsSheetHeaders(client, sheetId);

  await client.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: "المكالمات!A:K",
    valueInputOption: "RAW",
    requestBody: {
      values: calls.map(rowValues),
    },
  });
}

const LEADS_HEADERS = ["وقت الاتصال", "رقم الهاتف", "الاسم", "نوع المكالمة", "الجهاز", "الحالة", "آخر تقييم"];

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
      requestBody: { values: [LEADS_HEADERS] },
    });
  } else {
    // Migrate existing sheet — add missing "آخر تقييم" column G if absent
    await migrateLeadsSheetHeaders(client, sheetId);
  }
}

async function migrateLeadsSheetHeaders(client: SheetsClient, sheetId: string): Promise<void> {
  try {
    const resp = await client.spreadsheets.values.get({ spreadsheetId: sheetId, range: "عملاء محتملون!1:1" });
    const existing: string[] = (resp.data.values?.[0] ?? []) as string[];

    const missing: Array<{ col: number; header: string }> = [];
    LEADS_HEADERS.forEach((h, i) => {
      if (existing[i] !== h) missing.push({ col: i, header: h });
    });
    if (missing.length === 0) return;

    const metaResp = await client.spreadsheets.get({ spreadsheetId: sheetId });
    const leadsSheet = metaResp.data.sheets?.find((s) => s.properties?.title === "عملاء محتملون");
    const sheetGid = leadsSheet?.properties?.sheetId ?? 0;

    const requests = missing.map(({ col, header }) => ({
      updateCells: {
        range: { sheetId: sheetGid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: header } }] }],
        fields: "userEnteredValue",
      },
    }));

    await client.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
    logger.info({ migrated: missing.map((m) => m.header) }, "Migrated عملاء محتملون sheet headers");
  } catch (err) {
    logger.warn({ err }, "migrateLeadsSheetHeaders failed (non-critical)");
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
        "",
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
      `SELECT c.call_id, c.phone, c.caller_name, c.type, c.duration, c.timestamp,
              c.device_id, c.is_first_call,
              ca.sentiment, ca.customer_evaluation, ca.summary as ai_summary
       FROM calls c
       LEFT JOIN call_analysis ca ON ca.call_id = c.call_id
       ORDER BY c.timestamp DESC`,
    )
    .all() as SheetRow[];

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

  const values = [CALLS_HEADERS, ...calls.map(rowValues)];

  try {
    await client.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: "المكالمات!A:K",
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
