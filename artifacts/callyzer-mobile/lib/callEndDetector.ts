import { AppState, Platform, type AppStateStatus } from "react-native";
import { syncCallLog, NEW_CALLERS_ONLY_KEY } from "./callSync";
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
} from "../modules/foreground-service";

export const CALL_MONITOR_ENABLED_KEY = "callyzer_call_monitor_enabled";

let _cleanup: (() => void) | null = null;
let _syncInProgress = false;

async function runPostCallSync(): Promise<void> {
  if (_syncInProgress) return;
  _syncInProgress = true;
  try {
    // Notify user via foreground service notification that analysis is starting
    updateForegroundServiceStatus("جارٍ مزامنة المكالمة...");

    // Read "new callers only" setting (default: true)
    const newCallersOnlyVal = await AsyncStorage.getItem(NEW_CALLERS_ONLY_KEY);
    const newCallersOnly = newCallersOnlyVal === null ? true : newCallersOnlyVal === "true";

    // 1. Sync call log — always runs; server returns newCallerCallIds
    const syncResult = await syncCallLog();
    const latestCallId = syncResult.latestCallId;
    const newCallerCallIds = syncResult.newCallerCallIds ?? [];

    // 2. Gate recording upload on caller type
    const isNewCaller = latestCallId ? newCallerCallIds.includes(latestCallId) : false;
    const shouldUpload = !newCallersOnly || isNewCaller;

    if (!shouldUpload) {
      // Known caller — skip recording upload
      updateForegroundServiceStatus("يعمل — يرصد نهاية المكالمات");
      return;
    }

    if (isNewCaller) {
      updateForegroundServiceStatus("متصل جديد — جارٍ رفع التسجيل للتحليل...");
    } else {
      updateForegroundServiceStatus("جارٍ رفع التسجيل للتحليل...");
    }

    // 3. Upload latest recording for new callers (or all when mode is off)
    const result = await uploadLatestRecording(latestCallId, newCallersOnly);
    if (result.success) {
      await persistLastUploadTime(Date.now());
      updateForegroundServiceStatus("✓ تم رفع التسجيل للتحليل — يعمل");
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
