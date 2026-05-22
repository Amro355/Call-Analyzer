import { PermissionsAndroid, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import * as Device from "expo-device";

export const LAST_SYNC_TS_KEY = "callyzer_last_sync_ts";
export const SERVER_URL_KEY = "callyzer_server_url";
export const DEVICE_NAME_KEY = "callyzer_device_name";
export const OWNER_NAME_KEY = "callyzer_owner_name";
export const NEW_CALLERS_ONLY_KEY = "callyzer_new_callers_only";

type CallType = "INCOMING" | "OUTGOING" | "MISSED" | "REJECTED";

function rawTypeToCallType(rawType: string | number): CallType {
  const n = typeof rawType === "string" ? parseInt(rawType) : rawType;
  switch (n) {
    case 1: return "INCOMING";
    case 2: return "OUTGOING";
    case 3: return "MISSED";
    case 5: return "REJECTED";
    default: return "INCOMING";
  }
}

export function getDeviceId(): string {
  const model = Device.modelName?.replace(/\s/g, "_") ?? "unknown";
  const build = Device.osInternalBuildId ?? Platform.OS;
  return `android_${model}_${build}`.slice(0, 60);
}

export async function requestCallLogPermission(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
      {
        title: "إذن سجل المكالمات",
        message:
          "يحتاج Callyzer إلى صلاحية قراءة سجل المكالمات لمزامنة بياناتك تلقائياً.",
        buttonPositive: "السماح",
        buttonNegative: "رفض",
        buttonNeutral: "لاحقاً",
      },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

export type SyncResult = {
  synced: number;
  firstCallers: number;
  skipped: number;
  error?: string;
  /** call_id of the most recently synced call (by timestamp) */
  latestCallId?: string;
  /** call_ids that are confirmed first-time callers by the server */
  newCallerCallIds?: string[];
};

/**
 * Read the most recent call from expo-call-log (last 30 min) without syncing to server.
 * Returns null if permission denied, no calls found, or native module unavailable.
 */
export async function getLatestCallInfo(): Promise<{ phone: string; call_id: string; timestamp: string } | null> {
  const hasPermission = await requestCallLogPermission();
  if (!hasPermission) return null;
  try {
    const CallLog = (await import("expo-call-log")).default;
    const sinceMs = Date.now() - 30 * 60 * 1000;
    const rawCalls = await CallLog.load(5, { minTimestamp: sinceMs });
    if (rawCalls.length === 0) return null;
    const sorted = [...rawCalls].sort(
      (a, b) => parseInt(b.timestamp) - parseInt(a.timestamp),
    );
    const latest = sorted[0];
    const ts = parseInt(latest.timestamp);
    const deviceId = getDeviceId();
    const call_id = `${deviceId}_${ts}_${latest.phoneNumber.replace(/\D/g, "").slice(-8)}`;
    return {
      phone: latest.phoneNumber || "+0000000000",
      call_id,
      timestamp: new Date(ts).toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Ask the server which of the given phone numbers are first-time callers
 * (not present in the contacts table). Falls back to treating all as new on error.
 */
export async function checkNewCallers(
  phones: string[],
): Promise<{ newPhones: string[] }> {
  if (phones.length === 0) return { newPhones: [] };
  const serverUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  if (!serverUrl) return { newPhones: phones };
  try {
    const response = await axios.post(
      `${serverUrl.replace(/\/$/, "")}/api/sync/check-new`,
      { phones },
      { timeout: 5000 },
    );
    return response.data as { newPhones: string[] };
  } catch {
    // On network error treat all as new so we never silently miss a new caller
    return { newPhones: phones };
  }
}

export async function syncCallLog(sinceOverrideMs?: number): Promise<SyncResult> {
  const [serverUrl, deviceName, ownerName, lastSyncTs] = await Promise.all([
    AsyncStorage.getItem(SERVER_URL_KEY),
    AsyncStorage.getItem(DEVICE_NAME_KEY),
    AsyncStorage.getItem(OWNER_NAME_KEY),
    AsyncStorage.getItem(LAST_SYNC_TS_KEY),
  ]);

  if (!serverUrl) {
    return { synced: 0, firstCallers: 0, skipped: 0, error: "لم يتم تحديد رابط الخادم بعد" };
  }

  const hasPermission = await requestCallLogPermission();
  if (!hasPermission) {
    return { synced: 0, firstCallers: 0, skipped: 0, error: "تم رفض صلاحية قراءة سجل المكالمات" };
  }

  // On first sync (no LAST_SYNC_TS_KEY stored) fetch ALL call history (minTimestamp=0).
  // On subsequent syncs, only fetch calls since the last sync timestamp.
  const sinceMs =
    sinceOverrideMs ??
    (lastSyncTs ? parseInt(lastSyncTs) : 0);

  let rawCalls: import("expo-call-log").CallLog[] = [];
  try {
    const CallLog = (await import("expo-call-log")).default;
    // Load up to 5000 calls to capture full history
    rawCalls = await CallLog.load(5000, { minTimestamp: sinceMs });
  } catch {
    return {
      synced: 0,
      firstCallers: 0,
      skipped: 0,
      error: "قراءة سجل المكالمات تتطلب نسخة التطوير (dev build)",
    };
  }

  const deviceId = getDeviceId();

  const calls = rawCalls
    .filter((c) => parseInt(c.timestamp) > sinceMs)
    .map((c) => {
      const ts = parseInt(c.timestamp);
      return {
        call_id: `${deviceId}_${ts}_${c.phoneNumber.replace(/\D/g, "").slice(-8)}`,
        phone: c.phoneNumber || "+0000000000",
        caller_name: c.name?.trim() || null,
        type: rawTypeToCallType(c.rawType),
        duration: c.duration,
        timestamp: new Date(ts).toISOString(),
      };
    });

  if (calls.length === 0) {
    await AsyncStorage.setItem(LAST_SYNC_TS_KEY, String(Date.now()));
    return { synced: 0, firstCallers: 0, skipped: 0 };
  }

  // Determine the latest call_id by timestamp (most recent call)
  const sortedByTs = [...calls].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  const latestCallId = sortedByTs[0]?.call_id;

  // Split into chunks of 500 to avoid 413 Payload Too Large
  const CHUNK_SIZE = 500;
  const chunks: typeof calls[] = [];
  for (let i = 0; i < calls.length; i += CHUNK_SIZE) {
    chunks.push(calls.slice(i, i + CHUNK_SIZE));
  }

  let totalSynced = 0;
  let totalFirstCallers = 0;
  let totalSkipped = 0;
  const allNewCallerCallIds: string[] = [];

  for (const chunk of chunks) {
    const response = await axios.post(
      `${serverUrl.replace(/\/$/, "")}/api/sync`,
      {
        device_id: deviceId,
        device_name: deviceName ?? Device.modelName ?? "Android Device",
        owner_name: ownerName ?? null,
        phone_number: null,
        calls: chunk,
      },
      { timeout: 30000 },
    );
    const serverData = response.data as SyncResult;
    totalSynced += serverData.synced ?? 0;
    totalFirstCallers += serverData.firstCallers ?? 0;
    totalSkipped += serverData.skipped ?? 0;
    if (serverData.newCallerCallIds) {
      allNewCallerCallIds.push(...serverData.newCallerCallIds);
    }
  }

  await AsyncStorage.setItem(LAST_SYNC_TS_KEY, String(Date.now()));
  return {
    synced: totalSynced,
    firstCallers: totalFirstCallers,
    skipped: totalSkipped,
    latestCallId,
    newCallerCallIds: allNewCallerCallIds,
  };
}
