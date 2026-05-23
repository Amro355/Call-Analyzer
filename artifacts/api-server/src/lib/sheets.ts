import { logger } from "./logger";
import { getDb, getSetting, setSetting } from "./database";
import type { SheetsCaller } from "./sheetsClient";

const SPREADSHEET_ID_KEY = "sheets_spreadsheet_id";
const CONTACTS_SHEET_ID_KEY = "sheets_contacts_id";
const NEW_CUSTOMERS_SHEET_ID_KEY = "sheets_new_customers_id";

// المكالمات columns: A=call_id, B=الوقت, C=الرقم, D=الاسم, E=النوع,
//                    F=المدة, G=الجهاز, H=متصل جديد, I=المشاعر, J=تقييم العميل, K=ملخص التحليل
const CALLS_HEADERS = [
  "call_id", "الوقت", "الرقم", "الاسم", "النوع",
  "المدة (ثانية)", "الجهاز", "متصل جديد",
  "المشاعر", "تقييم العميل", "ملخص التحليل",
];

const CONTACTS_HEADERS = [
  "الرقم", "الاسم", "عدد المكالمات", "أول اتصال", "آخر اتصال", "الوسوم", "ملاحظات", "تم الاتصال",
  "المشاعر", "تقييم العميل", "ملخص التحليل",
];

const NEW_CUSTOMERS_HEADERS = [
  "call_id", "الوقت", "الرقم", "الاسم", "النوع", "المدة (ثانية)", "الجهاز",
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
  call_id?: string | null;
  phone?: string | null;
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

let getCallerFactory: (() => Promise<SheetsCaller>) | null = null;
let spreadsheetId: string | null = null;
let contactsSheetId: string | null = null;
let newCustomersSheetId: string | null = null;

export function registerSheetsClient(fn: () => Promise<SheetsCaller>): void {
  getCallerFactory = fn;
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

// ── REST helpers ──────────────────────────────────────────────────────────────

function enc(range: string): string {
  return encodeURIComponent(range);
}

type SpreadsheetMeta = {
  spreadsheetId?: string;
  sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
};

type ValuesResponse = {
  values?: string[][];
};

async function sheetsGet(call: SheetsCaller, spreadsheetId: string): Promise<SpreadsheetMeta> {
  return (await call("GET", `/v4/spreadsheets/${spreadsheetId}`)) as SpreadsheetMeta;
}

async function valuesGet(call: SheetsCaller, spreadsheetId: string, range: string): Promise<ValuesResponse> {
  return (await call("GET", `/v4/spreadsheets/${spreadsheetId}/values/${enc(range)}`)) as ValuesResponse;
}

async function valuesUpdate(call: SheetsCaller, spreadsheetId: string, range: string, values: string[][]): Promise<void> {
  await call("PUT", `/v4/spreadsheets/${spreadsheetId}/values/${enc(range)}?valueInputOption=RAW`, { values });
}

async function valuesAppend(call: SheetsCaller, spreadsheetId: string, range: string, values: string[][]): Promise<void> {
  await call("POST", `/v4/spreadsheets/${spreadsheetId}/values/${enc(range)}:append?valueInputOption=RAW`, { values });
}

async function valuesClear(call: SheetsCaller, spreadsheetId: string, range: string): Promise<void> {
  await call("POST", `/v4/spreadsheets/${spreadsheetId}/values/${enc(range)}:clear`);
}

async function batchUpdate(call: SheetsCaller, spreadsheetId: string, requests: unknown[]): Promise<void> {
  await call("POST", `/v4/spreadsheets/${spreadsheetId}:batchUpdate`, { requests });
}

// ── Spreadsheet bootstrap ─────────────────────────────────────────────────────

async function createSpreadsheet(
  call: SheetsCaller,
  title: string,
  headers: string[],
  sheetName: string,
): Promise<string> {
  const response = (await call("POST", "/v4/spreadsheets", {
    properties: { title },
    sheets: [{
      properties: { title: sheetName },
      data: [{
        startRow: 0, startColumn: 0,
        rowData: [{ values: headers.map((v) => ({ userEnteredValue: { stringValue: v } })) }],
      }],
    }],
  })) as SpreadsheetMeta;
  return response.spreadsheetId!;
}

async function ensureSpreadsheet(call: SheetsCaller): Promise<string> {
  if (!spreadsheetId) spreadsheetId = getSetting(SPREADSHEET_ID_KEY);
  if (spreadsheetId) return spreadsheetId;
  const id = await createSpreadsheet(call, "Callyzer — جميع المكالمات", CALLS_HEADERS, "المكالمات");
  spreadsheetId = id;
  setSetting(SPREADSHEET_ID_KEY, id);
  logger.info({ spreadsheetId: id }, "Created calls spreadsheet");
  return id;
}

async function ensureContactsSpreadsheet(call: SheetsCaller): Promise<string> {
  if (!contactsSheetId) contactsSheetId = getSetting(CONTACTS_SHEET_ID_KEY);
  if (contactsSheetId) return contactsSheetId;
  const id = await createSpreadsheet(call, "Callyzer — جهات الاتصال", CONTACTS_HEADERS, "جهات الاتصال");
  contactsSheetId = id;
  setSetting(CONTACTS_SHEET_ID_KEY, id);
  logger.info({ spreadsheetId: id }, "Created contacts spreadsheet");
  return id;
}

async function ensureNewCustomersSpreadsheet(call: SheetsCaller): Promise<string> {
  if (!newCustomersSheetId) newCustomersSheetId = getSetting(NEW_CUSTOMERS_SHEET_ID_KEY);
  if (newCustomersSheetId) return newCustomersSheetId;
  const id = await createSpreadsheet(call, "Callyzer — العملاء الجدد", NEW_CUSTOMERS_HEADERS, "العملاء الجدد");
  newCustomersSheetId = id;
  setSetting(NEW_CUSTOMERS_SHEET_ID_KEY, id);
  logger.info({ spreadsheetId: id }, "Created new customers spreadsheet");
  return id;
}

// ── Migrations ────────────────────────────────────────────────────────────────

export async function migrateCallsSheetHeaders(call: SheetsCaller, sheetId: string): Promise<void> {
  try {
    const resp = await valuesGet(call, sheetId, "المكالمات!1:1");
    const existingHeaders: string[] = (resp.values?.[0] ?? []);

    const missing: Array<{ col: number; header: string }> = [];
    CALLS_HEADERS.forEach((h, i) => {
      if (existingHeaders[i] !== h) missing.push({ col: i, header: h });
    });
    if (missing.length === 0) return;

    const meta = await sheetsGet(call, sheetId);
    const callsSheet = meta.sheets?.find((s) => s.properties?.title === "المكالمات");
    const sheetGid = callsSheet?.properties?.sheetId ?? 0;

    await batchUpdate(call, sheetId, missing.map(({ col, header }) => ({
      updateCells: {
        range: { sheetId: sheetGid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: header } }] }],
        fields: "userEnteredValue",
      },
    })));
    logger.info({ migrated: missing.map((m) => m.header) }, "Migrated المكالمات sheet headers");
  } catch (err) {
    logger.warn({ err }, "migrateCallsSheetHeaders failed (non-critical)");
  }
}

// ── Analysis sheet ────────────────────────────────────────────────────────────

export async function appendAnalysisToSheet(rows: AnalysisSheetRow[]): Promise<void> {
  if (!getCallerFactory || rows.length === 0) return;
  try {
    const call = await getCallerFactory();
    const sheetId = await ensureSpreadsheet(call);
    await ensureAnalysisSheet(call, sheetId);

    // Read existing data for upsert (match by call_id col A, or phone col F)
    const existing = await valuesGet(call, sheetId, "تحليل المكالمات!A:F");
    const existingRows = existing.values ?? [];

    const meta = await sheetsGet(call, sheetId);
    const analysisSheet = meta.sheets?.find((s) => s.properties?.title === "تحليل المكالمات");
    const sheetGid = analysisSheet?.properties?.sheetId ?? 0;

    const updateRequests: unknown[] = [];
    const toAppend: string[][] = [];

    for (const r of rows) {
      const evalLabel = r.customer_evaluation ? (EVAL_MAP[r.customer_evaluation] ?? r.customer_evaluation) : "";
      const newRow = [r.call_id ?? "", r.summary ?? "", r.sentiment ?? "", evalLabel, r.transcription ?? "", r.phone ?? ""];

      // Look for existing row: match call_id (col A) first, then phone (col F)
      let matchIdx = -1;
      if (r.call_id) {
        matchIdx = existingRows.findIndex((row, i) => i > 0 && row[0] === r.call_id);
      }
      if (matchIdx === -1 && r.phone) {
        matchIdx = existingRows.findIndex((row, i) => i > 0 && row[5] === r.phone);
      }

      if (matchIdx > 0) {
        // Update existing row in-place
        updateRequests.push({
          updateCells: {
            range: { sheetId: sheetGid, startRowIndex: matchIdx, endRowIndex: matchIdx + 1, startColumnIndex: 0, endColumnIndex: 6 },
            rows: [{ values: newRow.map((v) => ({ userEnteredValue: { stringValue: v } })) }],
            fields: "userEnteredValue",
          },
        });
      } else {
        toAppend.push(newRow);
      }
    }

    if (updateRequests.length > 0) {
      await batchUpdate(call, sheetId, updateRequests);
      logger.info({ updated: updateRequests.length }, "Updated existing analysis rows in Sheets");
    }
    if (toAppend.length > 0) {
      await valuesAppend(call, sheetId, "تحليل المكالمات!A:F", toAppend);
      logger.info({ appended: toAppend.length }, "Appended new analysis rows to Sheets");
    }

    await updateCallsSheetAnalysis(call, sheetId, rows);
    logger.info({ count: rows.length }, "appendAnalysisToSheet done");
  } catch (err) {
    logger.warn({ err }, "appendAnalysisToSheet failed (non-critical)");
  }
}

async function updateCallsSheetAnalysis(
  call: SheetsCaller,
  sheetId: string,
  rows: AnalysisSheetRow[],
): Promise<void> {
  try {
    const callsData = await valuesGet(call, sheetId, "المكالمات!A:K");
    const sheetRows = callsData.values ?? [];

    const meta = await sheetsGet(call, sheetId);
    const callsSheet = meta.sheets?.find((s) => s.properties?.title === "المكالمات");
    const sheetGid = callsSheet?.properties?.sheetId ?? 0;

    const requests: unknown[] = [];
    for (const analysis of rows) {
      if (!analysis.call_id) continue;
      for (let i = 1; i < sheetRows.length; i++) {
        if (sheetRows[i]?.[0] === analysis.call_id) {
          requests.push({
            updateCells: {
              range: { sheetId: sheetGid, startRowIndex: i, endRowIndex: i + 1, startColumnIndex: 8, endColumnIndex: 11 },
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
      await batchUpdate(call, sheetId, requests);
      logger.info({ updatedRows: requests.length }, "Updated analysis columns in المكالمات sheet");
    }
  } catch (err) {
    logger.warn({ err }, "updateCallsSheetAnalysis failed (non-critical)");
  }
}

async function ensureAnalysisSheet(call: SheetsCaller, sheetId: string): Promise<void> {
  try {
    const meta = await sheetsGet(call, sheetId);
    const exists = meta.sheets?.some((s) => s.properties?.title === "تحليل المكالمات");
    if (!exists) {
      await batchUpdate(call, sheetId, [{ addSheet: { properties: { title: "تحليل المكالمات" } } }]);
      await valuesUpdate(call, sheetId, "تحليل المكالمات!A1", [["رقم المكالمة", "الملخص", "المشاعر", "تقييم العميل", "النص المفرَّغ", "رقم الهاتف"]]);
      return;
    }
    // Migrate: add "رقم الهاتف" column F if missing
    const headers = await valuesGet(call, sheetId, "تحليل المكالمات!A1:F1");
    const row = headers.values?.[0] ?? [];
    if (!row.includes("رقم الهاتف")) {
      await valuesUpdate(call, sheetId, "تحليل المكالمات!F1", [["رقم الهاتف"]]);
    }
  } catch { /* ignore */ }
}

async function ensureContactsSheet(call: SheetsCaller, sheetId: string): Promise<void> {
  try {
    const meta = await sheetsGet(call, sheetId);
    const exists = meta.sheets?.some((s) => s.properties?.title === "جهات الاتصال");
    if (!exists) {
      await batchUpdate(call, sheetId, [{ addSheet: { properties: { title: "جهات الاتصال" } } }]);
      await valuesUpdate(call, sheetId, "جهات الاتصال!A1", [CONTACTS_HEADERS]);
    } else {
      // Migrate: ensure analysis columns (I, J, K) exist
      const resp = await valuesGet(call, sheetId, "جهات الاتصال!1:1");
      const existing: string[] = (resp.values?.[0] ?? []);
      const missingAnalysis = CONTACTS_HEADERS.slice(8).filter((h, i) => existing[8 + i] !== h);
      if (missingAnalysis.length > 0) {
        const sheetMeta = await sheetsGet(call, sheetId);
        const contactsSheet = sheetMeta.sheets?.find((s) => s.properties?.title === "جهات الاتصال");
        const gid = contactsSheet?.properties?.sheetId ?? 0;
        await batchUpdate(call, sheetId, CONTACTS_HEADERS.slice(8).map((h, i) => ({
          updateCells: {
            range: { sheetId: gid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 8 + i, endColumnIndex: 9 + i },
            rows: [{ values: [{ userEnteredValue: { stringValue: h } }] }],
            fields: "userEnteredValue",
          },
        })));
        logger.info({ migrated: missingAnalysis }, "Migrated جهات الاتصال sheet with analysis columns");
      }
    }
  } catch { /* ignore */ }
}

async function ensureNewCustomersSheet(call: SheetsCaller, sheetId: string): Promise<void> {
  try {
    const meta = await sheetsGet(call, sheetId);
    const exists = meta.sheets?.some((s) => s.properties?.title === "العملاء الجدد");
    if (!exists) {
      await batchUpdate(call, sheetId, [{ addSheet: { properties: { title: "العملاء الجدد" } } }]);
      await valuesUpdate(call, sheetId, "العملاء الجدد!A1", [NEW_CUSTOMERS_HEADERS]);
    }
  } catch { /* ignore */ }
}

// ── Leads sheet ───────────────────────────────────────────────────────────────

const LEADS_HEADERS = ["وقت الاتصال", "رقم الهاتف", "الاسم", "نوع المكالمة", "الجهاز", "الحالة", "آخر تقييم"];

export async function updateLeadEvaluation(phone: string, customer_evaluation: string): Promise<void> {
  if (!getCallerFactory) return;
  try {
    const call = await getCallerFactory();
    const sheetId = await ensureSpreadsheet(call);
    await ensureLeadsSheet(call, sheetId);

    const leadsData = await valuesGet(call, sheetId, "عملاء محتملون!A:G");
    const rows = leadsData.values ?? [];

    const meta = await sheetsGet(call, sheetId);
    const leadsSheet = meta.sheets?.find((s) => s.properties?.title === "عملاء محتملون");
    const sheetGid = leadsSheet?.properties?.sheetId ?? 0;

    const evalLabel = EVAL_MAP[customer_evaluation] ?? customer_evaluation;
    const requests: unknown[] = [];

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
      await batchUpdate(call, sheetId, requests);
      logger.info({ phone, customer_evaluation, updatedRows: requests.length }, "Updated lead evaluation in Sheets");
    }
  } catch (err) {
    logger.warn({ err }, "updateLeadEvaluation failed (non-critical)");
  }
}

// ── Calls sheet ───────────────────────────────────────────────────────────────

export async function appendCallsToSheet(calls: SheetRow[]): Promise<void> {
  if (!getCallerFactory) return;

  const call = await getCallerFactory();
  const sheetId = await ensureSpreadsheet(call);
  await migrateCallsSheetHeaders(call, sheetId);
  await valuesAppend(call, sheetId, "المكالمات!A:K", calls.map(rowValues));
}

async function ensureLeadsSheet(call: SheetsCaller, sheetId: string): Promise<void> {
  const meta = await sheetsGet(call, sheetId);
  const exists = meta.sheets?.some((s) => s.properties?.title === "عملاء محتملون");
  if (!exists) {
    await batchUpdate(call, sheetId, [{ addSheet: { properties: { title: "عملاء محتملون" } } }]);
    await valuesUpdate(call, sheetId, "عملاء محتملون!A1", [LEADS_HEADERS]);
  } else {
    await migrateLeadsSheetHeaders(call, sheetId);
  }
}

async function migrateLeadsSheetHeaders(call: SheetsCaller, sheetId: string): Promise<void> {
  try {
    const resp = await valuesGet(call, sheetId, "عملاء محتملون!1:1");
    const existing: string[] = (resp.values?.[0] ?? []);

    const missing: Array<{ col: number; header: string }> = [];
    LEADS_HEADERS.forEach((h, i) => {
      if (existing[i] !== h) missing.push({ col: i, header: h });
    });
    if (missing.length === 0) return;

    const meta = await sheetsGet(call, sheetId);
    const leadsSheet = meta.sheets?.find((s) => s.properties?.title === "عملاء محتملون");
    const sheetGid = leadsSheet?.properties?.sheetId ?? 0;

    await batchUpdate(call, sheetId, missing.map(({ col, header }) => ({
      updateCells: {
        range: { sheetId: sheetGid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: header } }] }],
        fields: "userEnteredValue",
      },
    })));
    logger.info({ migrated: missing.map((m) => m.header) }, "Migrated عملاء محتملون sheet headers");
  } catch (err) {
    logger.warn({ err }, "migrateLeadsSheetHeaders failed (non-critical)");
  }
}

export async function appendLeadsToSheet(leads: LeadRow[]): Promise<void> {
  if (!getCallerFactory || leads.length === 0) return;

  const call = await getCallerFactory();
  const sheetId = await ensureSpreadsheet(call);
  await ensureLeadsSheet(call, sheetId);

  await valuesAppend(call, sheetId, "عملاء محتملون!A:G", leads.map((l) => [
    l.timestamp,
    l.phone,
    l.caller_name ?? "",
    TYPE_MAP[l.type] ?? l.type,
    l.device_id,
    "جديد",
    "",
  ]));

  logger.info({ count: leads.length }, "Appended leads to Sheets");
}

// ── Full export ───────────────────────────────────────────────────────────────

type ContactRow = {
  phone: string;
  name: string | null;
  call_count: number;
  first_seen: string | null;
  last_seen: string | null;
  tags: string | null;
  notes: string | null;
  callback_done: number;
  sentiment: string | null;
  customer_evaluation: string | null;
  ai_summary: string | null;
};

export async function exportAllCallsToSheet(): Promise<{
  success: boolean;
  spreadsheetUrl: string | null;
  contactsUrl: string | null;
  callsUrl: string | null;
  newCustomersUrl: string | null;
  message: string | null;
}> {
  const fail = (message: string) => ({
    success: false,
    spreadsheetUrl: null,
    contactsUrl: null,
    callsUrl: null,
    newCustomersUrl: null,
    message,
  });

  if (!getCallerFactory) return fail("Google Sheets غير متصل. يرجى ربط حسابك من إعدادات التطبيق.");

  const db = getDb();

  const calls = db.prepare(
    `SELECT c.call_id, c.phone, c.caller_name, c.type, c.duration, c.timestamp,
            c.device_id, c.is_first_call,
            ca.sentiment, ca.customer_evaluation, ca.summary as ai_summary
     FROM calls c LEFT JOIN call_analysis ca ON ca.call_id = c.call_id
     ORDER BY c.timestamp DESC`,
  ).all() as SheetRow[];

  const contacts = db.prepare(
    `SELECT c.phone, c.name, c.call_count, c.first_seen, c.last_seen, c.tags, c.notes, c.callback_done,
            ca.sentiment, ca.customer_evaluation, ca.summary as ai_summary
     FROM contacts c
     LEFT JOIN call_analysis ca ON ca.id = (
       SELECT id FROM call_analysis
       WHERE status = 'done'
         AND (phone = c.phone
              OR call_id IN (SELECT call_id FROM calls WHERE phone = c.phone AND call_id IS NOT NULL))
       ORDER BY id DESC LIMIT 1
     )
     ORDER BY c.last_seen DESC`,
  ).all() as ContactRow[];

  const newCustomers = db.prepare(
    `SELECT c.call_id, c.phone, c.caller_name, c.type, c.duration, c.timestamp,
            c.device_id, c.is_first_call,
            ca.sentiment, ca.customer_evaluation, ca.summary as ai_summary
     FROM calls c LEFT JOIN call_analysis ca ON ca.call_id = c.call_id
     WHERE c.is_first_call = 1 ORDER BY c.timestamp DESC`,
  ).all() as SheetRow[];

  type AnalysisExportRow = {
    call_id: string | null;
    phone: string | null;
    summary: string | null;
    sentiment: string | null;
    customer_evaluation: string | null;
    transcription: string | null;
  };
  const allAnalyses = db.prepare(
    `SELECT call_id, phone, summary, sentiment, customer_evaluation, transcription
     FROM call_analysis WHERE status = 'done' ORDER BY id DESC`,
  ).all() as AnalysisExportRow[];

  let call: SheetsCaller;
  try {
    call = await getCallerFactory();
  } catch (err) {
    logger.error({ err }, "Failed to acquire Google Sheets caller");
    return fail("فشل الاتصال بـ Google Sheets. تحقق من إعدادات OAuth.");
  }

  let callsSheetId: string;
  let contactsSheetId_: string;
  let newCustSheetId: string;

  try {
    [callsSheetId, contactsSheetId_, newCustSheetId] = await Promise.all([
      ensureSpreadsheet(call),
      ensureContactsSpreadsheet(call),
      ensureNewCustomersSpreadsheet(call),
    ]);
    // Ensure analysis sheet exists (with migration for phone column)
    await ensureAnalysisSheet(call, callsSheetId);
  } catch (err) {
    logger.error({ err }, "Failed to ensure spreadsheets");
    return fail("فشل الوصول إلى جداول البيانات. تحقق من صلاحيات الحساب.");
  }

  try {
    // ── جميع المكالمات ───────────────────────────────────────────────────
    const callValues = [CALLS_HEADERS, ...calls.map(rowValues)];
    await valuesClear(call, callsSheetId, "المكالمات!A:K");
    await valuesUpdate(call, callsSheetId, "المكالمات!A1", callValues);

    // ── جهات الاتصال ────────────────────────────────────────────────────
    const contactValues = [
      CONTACTS_HEADERS,
      ...contacts.map((c) => [
        c.phone, c.name ?? "", String(c.call_count),
        c.first_seen ?? "", c.last_seen ?? "",
        c.tags ?? "", c.notes ?? "",
        c.callback_done ? "نعم" : "لا",
        c.sentiment ?? "",
        c.customer_evaluation ? (EVAL_MAP[c.customer_evaluation] ?? c.customer_evaluation) : "",
        c.ai_summary ?? "",
      ]),
    ];
    await valuesClear(call, contactsSheetId_, "جهات الاتصال!A:K");
    await valuesUpdate(call, contactsSheetId_, "جهات الاتصال!A1", contactValues);

    // ── العملاء الجدد ────────────────────────────────────────────────────
    const newCustValues = [
      NEW_CUSTOMERS_HEADERS,
      ...newCustomers.map((c) => [
        c.call_id ?? "", c.timestamp, c.phone, c.caller_name ?? "",
        TYPE_MAP[c.type] ?? c.type, String(c.duration), c.device_id,
        c.sentiment ?? "",
        c.customer_evaluation ? (EVAL_MAP[c.customer_evaluation] ?? c.customer_evaluation) : "",
        c.ai_summary ?? "",
      ]),
    ];
    await valuesClear(call, newCustSheetId, "العملاء الجدد!A:J");
    await valuesUpdate(call, newCustSheetId, "العملاء الجدد!A1", newCustValues);

    // ── تحليل المكالمات (كامل) ────────────────────────────────────────
    if (allAnalyses.length > 0) {
      const analysisValues = [
        ["رقم المكالمة", "الملخص", "المشاعر", "تقييم العميل", "النص المفرَّغ", "رقم الهاتف"],
        ...allAnalyses.map((a) => [
          a.call_id ?? "",
          a.summary ?? "",
          a.sentiment ?? "",
          a.customer_evaluation ? (EVAL_MAP[a.customer_evaluation] ?? a.customer_evaluation) : "",
          a.transcription ?? "",
          a.phone ?? "",
        ]),
      ];
      await valuesClear(call, callsSheetId, "تحليل المكالمات!A:F");
      await valuesUpdate(call, callsSheetId, "تحليل المكالمات!A1", analysisValues);
    }

  } catch (err) {
    logger.error({ err }, "Failed to write rows to spreadsheets");
    return fail("فشلت عملية الكتابة إلى جداول البيانات. حاول مجدداً.");
  }

  const toUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;

  logger.info(
    { calls: calls.length, contacts: contacts.length, newCustomers: newCustomers.length, analyses: allAnalyses.length },
    "Full export to 3 separate Sheets complete",
  );

  return {
    success: true,
    spreadsheetUrl: toUrl(callsSheetId),
    contactsUrl: toUrl(contactsSheetId_),
    callsUrl: toUrl(callsSheetId),
    newCustomersUrl: toUrl(newCustSheetId),
    message: `تم التصدير: ${calls.length} مكالمة · ${contacts.length} جهة اتصال · ${newCustomers.length} عميل جديد · ${allAnalyses.length} تحليل`,
  };
}
