import { AppState, Platform, type AppStateStatus } from "react-native";
import { syncCallLog } from "./callSync";
import {
  uploadLatestRecording,
  isAutoscanEnabled,
  persistLastUploadTime,
  incrementFailedUploadCount,
} from "./recordingsWatcher";
import {
  addPhoneStateListener,
  isNativePhoneStateAvailable,
  type PhoneCallState,
} from "../modules/phone-state";

export const CALL_MONITOR_ENABLED_KEY = "callyzer_call_monitor_enabled";

let _cleanup: (() => void) | null = null;
let _syncInProgress = false;

async function runPostCallSync(): Promise<void> {
  if (_syncInProgress) return;
  _syncInProgress = true;
  try {
    const syncResult = await syncCallLog();
    const latestCallId = syncResult.latestCallId;
    if (await isAutoscanEnabled()) {
      const result = await uploadLatestRecording(latestCallId);
      if (result.success) {
        await persistLastUploadTime(Date.now());
      } else if (result.error) {
        await incrementFailedUploadCount();
      }
    }
  } catch (err) {
    console.warn("[callEndDetector] post-call sync error:", err);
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

  // Prefer native phone-state events on Android; fall back to AppState heuristic
  if (Platform.OS === "android" && isNativePhoneStateAvailable) {
    _cleanup = startNativeDetection();
  } else {
    _cleanup = startAppStateDetection();
  }

  return () => {
    _cleanup?.();
    _cleanup = null;
  };
}

export function stopCallEndMonitoring(): void {
  _cleanup?.();
  _cleanup = null;
}

export function isCallEndMonitoringActive(): boolean {
  return _cleanup !== null;
}
