import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { SERVER_URL_KEY, NEW_CALLERS_ONLY_KEY } from "./callSync";

export const RECORDINGS_FOLDER_URI_KEY = "callyzer_recordings_folder_uri";
export const UPLOADED_RECORDINGS_KEY = "callyzer_uploaded_recordings";
export const RECORDINGS_AUTOSCAN_KEY = "callyzer_recordings_autoscan";
export const LAST_UPLOAD_TS_KEY = "callyzer_last_upload_ts";
export const FAILED_UPLOAD_COUNT_KEY = "callyzer_failed_upload_count";

const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav", ".aac", ".ogg", ".amr", ".3gp", ".mp4"];

export type ScanResult = {
  scanned: number;
  uploaded: number;
  failed: number;
  errors: string[];
};

function extractPhoneFromFilename(name: string): string | null {
  // Common patterns: "+966501234567", "0501234567", "966501234567"
  const cleaned = name.replace(/[_\-\s]/g, " ");
  const match = cleaned.match(/(\+?\d{9,15})/);
  if (!match) return null;
  return match[1];
}

function isAudioFile(name: string): boolean {
  const lower = name.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function getMimeType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".aac")) return "audio/aac";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".amr") || lower.endsWith(".3gp")) return "audio/amr";
  return "audio/mpeg";
}

export async function pickRecordingsFolder(): Promise<string | null> {
  if (Platform.OS !== "android") {
    throw new Error("اختيار المجلد متاح فقط على Android");
  }
  const SAF = FileSystem.StorageAccessFramework;
  const result = await SAF.requestDirectoryPermissionsAsync();
  if (!result.granted) return null;
  await AsyncStorage.setItem(RECORDINGS_FOLDER_URI_KEY, result.directoryUri);
  return result.directoryUri;
}

export async function getStoredRecordingsFolder(): Promise<string | null> {
  return AsyncStorage.getItem(RECORDINGS_FOLDER_URI_KEY);
}

export async function clearStoredRecordingsFolder(): Promise<void> {
  await AsyncStorage.removeItem(RECORDINGS_FOLDER_URI_KEY);
  await AsyncStorage.removeItem(UPLOADED_RECORDINGS_KEY);
}

async function getUploadedSet(): Promise<Set<string>> {
  const raw = await AsyncStorage.getItem(UPLOADED_RECORDINGS_KEY);
  if (!raw) return new Set();
  try {
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

async function persistUploadedSet(set: Set<string>): Promise<void> {
  // Cap at last 1000 to keep AsyncStorage small
  const arr = Array.from(set);
  const trimmed = arr.length > 1000 ? arr.slice(-1000) : arr;
  await AsyncStorage.setItem(UPLOADED_RECORDINGS_KEY, JSON.stringify(trimmed));
}

export type ScanProgressCallback = (current: number, total: number, filename: string) => void;

export type ScanOptions = {
  waitForAnalysis?: boolean;
  onProgress?: ScanProgressCallback;
};

const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes

async function pollUntilDone(serverUrl: string, pendingId: number): Promise<"done" | "failed" | "timeout"> {
  const base = serverUrl.replace(/\/$/, "");
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    try {
      const res = await fetch(`${base}/api/analysis/${pendingId}`);
      if (!res.ok) continue;
      const data = await res.json() as { status?: string };
      if (data.status === "done") return "done";
      if (data.status === "failed") return "failed";
      // still pending — keep polling
    } catch {
      // network hiccup — keep trying
    }
  }
  return "timeout";
}

export async function scanAndUploadNewRecordings(
  optionsOrCallback?: ScanOptions | ScanProgressCallback,
): Promise<ScanResult> {
  // Support legacy (callback-only) callers and new options object
  let options: ScanOptions = {};
  if (typeof optionsOrCallback === "function") {
    options = { onProgress: optionsOrCallback, waitForAnalysis: true };
  } else if (optionsOrCallback) {
    options = optionsOrCallback;
  }
  const { onProgress, waitForAnalysis = true } = options;
  const result: ScanResult = { scanned: 0, uploaded: 0, failed: 0, errors: [] };

  if (Platform.OS !== "android") {
    result.errors.push("متاح على Android فقط");
    return result;
  }

  const folderUri = await getStoredRecordingsFolder();
  if (!folderUri) {
    result.errors.push("لم يتم اختيار مجلد التسجيلات");
    return result;
  }

  const serverUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  // Bulk scan always uploads all new files regardless of "new callers only" setting.
  // That filter is only applied by callEndDetector (real-time post-call uploads).

  if (!serverUrl) {
    result.errors.push("لم يتم تحديد رابط الخادم");
    return result;
  }

  const SAF = FileSystem.StorageAccessFramework;
  let fileUris: string[] = [];
  try {
    fileUris = await SAF.readDirectoryAsync(folderUri);
  } catch (e) {
    result.errors.push(`فشل قراءة المجلد: ${String(e)}`);
    return result;
  }

  const audioFiles = fileUris.filter((uri) => {
    const decoded = decodeURIComponent(uri);
    const name = decoded.split("/").pop() ?? "";
    return isAudioFile(name);
  });

  result.scanned = audioFiles.length;

  const uploaded = await getUploadedSet();
  const newFiles = audioFiles.filter((uri) => !uploaded.has(uri));
  const total = newFiles.length;

  for (let idx = 0; idx < total; idx++) {
    const fileUri = newFiles[idx];
    const decoded = decodeURIComponent(fileUri);
    const filename = decoded.split("/").pop() ?? "recording.mp3";

    onProgress?.(idx + 1, total, filename);

    try {
      // Copy from content:// to cache file:// so we can upload via FormData
      const cachePath = `${FileSystem.cacheDirectory}saf_${Date.now()}_${filename}`;
      const data = await SAF.readAsStringAsync(fileUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      await FileSystem.writeAsStringAsync(cachePath, data, {
        encoding: FileSystem.EncodingType.Base64,
      });

      const formData = new FormData();
      formData.append("audio", {
        uri: cachePath,
        name: filename,
        type: getMimeType(filename),
      } as unknown as Blob);

      const phone = extractPhoneFromFilename(filename);
      if (phone) formData.append("phone", phone);

      const uploadHeaders: Record<string, string> = {
        "X-Original-Filename": filename,
      };

      const resp = await fetch(`${serverUrl.replace(/\/$/, "")}/api/analysis/upload`, {
        method: "POST",
        headers: uploadHeaders,
        body: formData,
      });

      // Cleanup cache file
      await FileSystem.deleteAsync(cachePath, { idempotent: true });

      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: resp.statusText }));
        result.failed += 1;
        result.errors.push(`${filename}: ${err.error ?? "فشل الرفع"}`);
        continue;
      }

      const respData = await resp.json() as { pending_id?: number };
      uploaded.add(fileUri);
      result.uploaded += 1;

      // In foreground mode, poll until this file's analysis finishes before the next.
      // In background mode (waitForAnalysis=false), skip polling so the task
      // completes quickly before Android's background execution limit.
      if (waitForAnalysis && respData.pending_id != null) {
        const pollResult = await pollUntilDone(serverUrl, respData.pending_id);
        if (pollResult === "failed") {
          result.errors.push(`${filename}: فشل التحليل`);
        }
      }
    } catch (e) {
      result.failed += 1;
      result.errors.push(`${filename}: ${String(e)}`);
    }
  }

  await persistUploadedSet(uploaded);
  return result;
}

export async function uploadLatestRecording(callId?: string, newCallersOnly?: boolean): Promise<{ success: boolean; error?: string }> {
  if (Platform.OS !== "android") return { success: false, error: "متاح على Android فقط" };

  const folderUri = await getStoredRecordingsFolder();
  if (!folderUri) return { success: false, error: "لم يتم اختيار مجلد التسجيلات" };

  const serverUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  if (!serverUrl) return { success: false, error: "لم يتم تحديد رابط الخادم" };

  const SAF = FileSystem.StorageAccessFramework;
  let fileUris: string[] = [];
  try {
    fileUris = await SAF.readDirectoryAsync(folderUri);
  } catch (e) {
    return { success: false, error: `فشل قراءة المجلد: ${String(e)}` };
  }

  const audioFiles = fileUris.filter((uri) => {
    const decoded = decodeURIComponent(uri);
    const name = decoded.split("/").pop() ?? "";
    return isAudioFile(name);
  });

  if (audioFiles.length === 0) return { success: false, error: "لا توجد ملفات صوتية" };

  // Sort by name descending (Cube ACR uses timestamp in filename) and take most recent
  const sorted = [...audioFiles].sort((a, b) => {
    const nameA = decodeURIComponent(a).split("/").pop() ?? "";
    const nameB = decodeURIComponent(b).split("/").pop() ?? "";
    return nameB.localeCompare(nameA);
  });
  const latestUri = sorted[0];
  const decoded = decodeURIComponent(latestUri);
  const filename = decoded.split("/").pop() ?? "recording.mp3";

  const uploaded = await getUploadedSet();
  if (uploaded.has(latestUri)) return { success: true }; // already uploaded

  try {
    const cachePath = `${FileSystem.cacheDirectory}saf_latest_${Date.now()}_${filename}`;
    const data = await SAF.readAsStringAsync(latestUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    await FileSystem.writeAsStringAsync(cachePath, data, {
      encoding: FileSystem.EncodingType.Base64,
    });

    const formData = new FormData();
    formData.append("audio", {
      uri: cachePath,
      name: filename,
      type: getMimeType(filename),
    } as unknown as Blob);

    const phone = extractPhoneFromFilename(filename);
    if (phone) formData.append("phone", phone);
    if (callId) formData.append("call_id", callId);

    const headers: Record<string, string> = {
      "X-Original-Filename": filename,
    };
    if (newCallersOnly) headers["X-New-Callers-Only"] = "true";

    const resp = await fetch(`${serverUrl.replace(/\/$/, "")}/api/analysis/upload`, {
      method: "POST",
      headers,
      body: formData,
    });

    await FileSystem.deleteAsync(cachePath, { idempotent: true });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: resp.statusText }));
      return { success: false, error: err.error ?? "فشل الرفع" };
    }

    uploaded.add(latestUri);
    await persistUploadedSet(uploaded);
    return { success: true };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

export async function isAutoscanEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(RECORDINGS_AUTOSCAN_KEY);
  return v === "true";
}

export async function setAutoscanEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(RECORDINGS_AUTOSCAN_KEY, enabled ? "true" : "false");
}

export async function persistLastUploadTime(ts: number): Promise<void> {
  await AsyncStorage.setItem(LAST_UPLOAD_TS_KEY, String(ts));
}

export async function getLastUploadTime(): Promise<number | null> {
  const v = await AsyncStorage.getItem(LAST_UPLOAD_TS_KEY);
  return v ? parseInt(v, 10) : null;
}

export async function incrementFailedUploadCount(): Promise<void> {
  const raw = await AsyncStorage.getItem(FAILED_UPLOAD_COUNT_KEY);
  const count = raw ? parseInt(raw, 10) : 0;
  await AsyncStorage.setItem(FAILED_UPLOAD_COUNT_KEY, String(count + 1));
}

export async function getFailedUploadCount(): Promise<number> {
  const raw = await AsyncStorage.getItem(FAILED_UPLOAD_COUNT_KEY);
  return raw ? parseInt(raw, 10) : 0;
}

export async function resetFailedUploadCount(): Promise<void> {
  await AsyncStorage.setItem(FAILED_UPLOAD_COUNT_KEY, "0");
}
