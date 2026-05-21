import { AppState, Platform, type AppStateStatus } from "react-native";
import { syncCallLog, getLatestCallInfo, checkNewCallers, NEW_CALLERS_ONLY_KEY, SERVER_URL_KEY } from "./callSync";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  uploadLatestRecording,
  persistLastUploadTime,
  incrementFailedUploadCount,
} from "./recordingsWatcher";
import {
  addPhoneStateListener,
  isNativePhoneStateAvailable,
  type PhoneCallState,
} from "../modules/phone-state";
import {
  startForegroundService,
  stopForegroundService,
  updateForegroundServiceStatus,
  showNewCallerNotification,
} from "../modules/foreground-service";

export const CALL_MONITOR_ENABLED_KEY = "callyzer_call_monitor_enabled";
export const NEW_CALLER_NOTIFICATIONS_KEY = "callyzer_new_caller_notifications_enabled";

let _cleanup: (() => void) | null = null;
let _syncInProgress = false;

const POLL_INTERVAL_MS = 8_000;
const POLL_MAX_ATTEMPTS = 15; // ~2 minutes total

async function pollAnalysisAndNotify(callId: string, phoneHint: string | null): Promise<void> {
  const serverUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  if (!serverUrl) return;

  const baseUrl = serverUrl.replace(/\/$/, "");

  for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
    await new Promise<void>((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));

    try {
      const resp = await fetch(`${baseUrl}/api/analysis/by-call/${encodeURIComponent(callId)}`);
      if (resp.ok) {
        const data = (await resp.json()) as { summary?: string; phone?: string };
        // Use local hint first, fall back to phone stored on the analysis row (extracted from filename)
        const phone = phoneHint ?? data.phone ?? callId;
        const summary = data.summary ?? "";

        // Check user preference before firing notification
        const notificationsVal = await AsyncStorage.getItem(NEW_CALLER_NOTIFICATIONS_KEY);
        const notificationsEnabled = notificationsVal === null ? true : notificationsVal === "true";
        if (notificationsEnabled) {
          showNewCallerNotification(phone, summary || "انتهى التحليل");
        }

        updateForegroundServiceStatus("✓ متصل جديد — انتهى التحليل — يعمل");
        return;
      }
      // 404 means not ready yet — keep polling
    } catch (e) {
      console.warn("[callEndDetector] poll attempt failed:", e);
    }
  }

  // Timed out — check preference then fire notification with whatever phone we have
  const notificationsVal = await AsyncStorage.getItem(NEW_CALLER_NOTIFICATIONS_KEY);
  const notificationsEnabled = notificationsVal === null ? true : notificationsVal === "true";
  if (phoneHint && notificationsEnabled) {
    showNewCallerNotification(phoneHint, "انتهى التحليل");
  }
  updateForegroundServiceStatus("يعمل — يرصد نهاية المكالمات");
}

async function runPostCallSync(): Promise<void> {
  if (_syncInProgress) return;
  _syncInProgress = true;
  try {
    updateForegroundServiceStatus("جارٍ فحص المتصل...");

    // 1. Read "new callers only" setting (default: true)
    const newCallersOnlyVal = await AsyncStorage.getItem(NEW_CALLERS_ONLY_KEY);
    const newCallersOnly = newCallersOnlyVal === null ? true : newCallersOnlyVal === "true";

    // 2. Read latest call info locally (no server round-trip yet)
    const latestCallInfo = await getLatestCallInfo();

    // 3. In "new callers only" mode: pre-check via check-new to avoid syncing known callers at all
    if (newCallersOnly && latestCallInfo) {
      const { newPhones } = await checkNewCallers([latestCallInfo.phone]);
      const isKnownCaller = !newPhones.includes(latestCallInfo.phone);
      if (isKnownCaller) {
        // Known caller — skip call log upload AND recording entirely
        updateForegroundServiceStatus("يعمل — يرصد نهاية المكالمات");
        return;
      }
    }

    // 4. Sync call log to server (reached here = new caller OR "all calls" mode)
    updateForegroundServiceStatus("جارٍ مزامنة سجل المكالمة...");
    const syncResult = await syncCallLog();
    const latestCallId = syncResult.latestCallId ?? latestCallInfo?.call_id;

    // 5. Use server's newCallerCallIds as the authoritative source for recording decision
    const newCallerCallIds = syncResult.newCallerCallIds ?? [];
    const confirmedNewCaller = latestCallId
      ? newCallerCallIds.includes(latestCallId)
      : false;

    if (!confirmedNewCaller) {
      // Server did not confirm this as a new caller — skip recording (call log already synced)
      updateForegroundServiceStatus("يعمل — يرصد نهاية المكالمات");
      return;
    }

    // 6. Confirmed new caller by server → upload recording for Whisper/GPT analysis
    updateForegroundServiceStatus("متصل جديد — جارٍ رفع التسجيل للتحليل...");
    const phone = latestCallInfo?.phone ?? null;
    const result = await uploadLatestRecording(latestCallId, true);
    if (result.success) {
      await persistLastUploadTime(Date.now());
      updateForegroundServiceStatus("✓ تم رفع التسجيل — جارٍ التحليل...");
      // Poll for analysis completion then fire heads-up notification
      if (latestCallId && phone) {
        pollAnalysisAndNotify(latestCallId, phone).catch((e) =>
          console.warn("[callEndDetector] pollAnalysisAndNotify error:", e),
        );
      }
    } else if (result.error) {
      if (!result.error.includes("already") && !result.error.includes("لا توجد")) {
        await incrementFailedUploadCount();
        updateForegroundServiceStatus("⚠ فشل الرفع — يعمل");
      } else {
        updateForegroundServiceStatus("يعمل — يرصد نهاية المكالمات");
      }
      console.warn("[callEndDetector] upload result:", result.error);
    }
  } catch (err) {
    console.warn("[callEndDetector] post-call sync error:", err);
    await incrementFailedUploadCount();
    updateForegroundServiceStatus("⚠ خطأ في المعالجة — يعمل");
  } finally {
    _syncInProgress = false;
  }
}

function startNativeDetection(): () => void {
  let previousState: PhoneCallState | null = null;

  const sub = addPhoneStateListener((state) => {
    // OFFHOOK → IDLE means the call just ended
    if (previousState === "OFFHOOK" && state === "IDLE") {
      // 5-second delay to let Cube ACR finish writing the recording file
      setTimeout(runPostCallSync, 5_000);
    }
    previousState = state;
  });

  return () => sub?.remove();
}

function startAppStateDetection(): () => void {
  let lastAppState: AppStateStatus = AppState.currentState;
  let backgroundEnteredAt: number | null = null;

  const subscription = AppState.addEventListener("change", (nextState) => {
    const comingFromBackground =
      (lastAppState === "background" || lastAppState === "inactive") &&
      nextState === "active";

    if (comingFromBackground && backgroundEnteredAt !== null) {
      const bgDurationMs = Date.now() - backgroundEnteredAt;
      // Trigger only when background window is 5s–15min (likely just finished a call)
      if (bgDurationMs >= 5_000 && bgDurationMs <= 15 * 60_000) {
        setTimeout(runPostCallSync, 5_000);
      }
      backgroundEnteredAt = null;
    }

    if (nextState === "background" || nextState === "inactive") {
      backgroundEnteredAt = Date.now();
    }

    lastAppState = nextState;
  });

  return () => subscription.remove();
}

export function startCallEndMonitoring(): () => void {
  if (_cleanup) {
    _cleanup();
    _cleanup = null;
  }

  // Start Android foreground service for persistent background monitoring
  startForegroundService();

  // Prefer native phone-state events on Android; fall back to AppState heuristic
  if (Platform.OS === "android" && isNativePhoneStateAvailable) {
    _cleanup = startNativeDetection();
  } else {
    _cleanup = startAppStateDetection();
  }

  return () => {
    _cleanup?.();
    _cleanup = null;
    stopForegroundService();
  };
}

export function stopCallEndMonitoring(): void {
  _cleanup?.();
  _cleanup = null;
  stopForegroundService();
}

export function isCallEndMonitoringActive(): boolean {
  return _cleanup !== null;
}
