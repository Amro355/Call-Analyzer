import { logger } from "./logger";
import { getDb, getSetting, setSetting } from "./database";
import type { sheets_v4 } from "googleapis";

const SPREADSHEET_ID_KEY = "sheets_spreadsheet_id";

type SheetsClient = sheets_v4.Sheets;

type SheetRow = {
  phone: string;
  caller_name: string | null;
  type: string;
  duration: number;
  timestamp: string;
  device_id: string;
  is_first_call: number;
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

function rowValues(call: SheetRow): string[] {
  const typeMap: Record<string, string> = {
    INCOMING: "واردة",
    OUTGOING: "صادرة",
    MISSED: "فائتة",
    REJECTED: "مرفوضة",
  };
  return [
    call.timestamp,
    call.phone,
    call.caller_name ?? "",
    typeMap[call.type] ?? call.type,
    String(call.duration),
    call.device_id,
    call.is_first_call ? "نعم" : "لا",
  ];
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
          data: [
            {
              startRow: 0,
              startColumn: 0,
              rowData: [
                {
                  values: [
                    "الوقت",
                    "الرقم",
                    "الاسم",
                    "النوع",
                    "المدة (ثانية)",
                    "الجهاز",
                    "متصل جديد",
                  ].map((v) => ({ userEnteredValue: { stringValue: v } })),
                },
              ],
            },
          ],
        },
      ],
    },
  });

  const newId = response.data.spreadsheetId!;
  setSpreadsheetId(newId);
  logger.info({ spreadsheetId: newId }, "Created Google Sheets spreadsheet");
  return newId;
}

export async function appendCallsToSheet(calls: SheetRow[]): Promise<void> {
  if (!getClient) return;

  const client = await getClient();
  const sheetId = await ensureSpreadsheet(client);

  await client.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: "المكالمات!A:G",
    valueInputOption: "RAW",
    requestBody: {
      values: calls.map(rowValues),
    },
  });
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
      message:
        "Google Sheets غير متصل. يرجى ربط حسابك من إعدادات التطبيق.",
    };
  }

  const db = getDb();
  const calls = db
    .prepare(
      "SELECT * FROM calls ORDER BY timestamp DESC",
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

  const headers = [
    "الوقت",
    "الرقم",
    "الاسم",
    "النوع",
    "المدة (ثانية)",
    "الجهاز",
    "متصل جديد",
  ];

  const values = [headers, ...calls.map(rowValues)];

  try {
    await client.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: "المكالمات!A:G",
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
