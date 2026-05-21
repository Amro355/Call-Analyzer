import { AppState, type AppStateStatus } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { syncCallLog } from "./callSync";
import { scanAndUploadNewRecordings, isAutoscanEnabled } from "./recordingsWatcher";

const LAST_CALL_END_CHECK_KEY = "callyzer_last_call_end_check";
const LAST_KNOWN_CALL_COUNT_KEY = "callyzer_last_call_count";

let _pollingTimer: ReturnType<typeof setInterval> | null = null;
let _appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
let _isRunning = false;

export async function checkAndTriggerPostCallSync(): Promise<boolean> {
  try {
    // Check for the native signal file written by CallStateReceiver.kt
    const signalPath = `${FileSystem.documentDirectory}../callyzer_call_ended.signal`;
    try {
      const content = await FileSystem.readAsStringAsync(signalPath);
      const callEndTime = parseInt(content.trim());
      const ageMs = Date.now() - callEndTime;

      // Signal is fresh (within last 10 minutes)
      if (!isNaN(callEndTime) && ageMs < 10 * 60 * 1000) {
        // Clear the signal file
        await FileSystem.writeAsStringAsync(signalPath, "0");
        return true;
      }
    } catch {
      // Signal file doesn't exist yet (native plugin not active)
    }

    // Fallback: check if call log has grown since last check
    const lastCheck = await AsyncStorage.getItem(LAST_CALL_END_CHECK_KEY);
    const lastCheckTime = lastCheck ? parseInt(lastCheck) : 0;
    const timeSinceLastCheck = Date.now() - lastCheckTime;

    // Only trigger if app was in background for < 10 minutes (likely just finished a call)
    if (timeSinceLastCheck > 0 && timeSinceLastCheck < 10 * 60 * 1000) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

async function runPostCallSync(): Promise<void> {
  if (_isRunning) return;
  _isRunning = true;
  try {
    await AsyncStorage.setItem(LAST_CALL_END_CHECK_KEY, String(Date.now()));
    await syncCallLog();
    if (await isAutoscanEnabled()) {
      try {
        await scanAndUploadNewRecordings();
      } catch { /* non-critical */ }
    }
  } finally {
    _isRunning = false;
  }
}

export function startCallEndMonitoring(): () => void {
  let lastAppState: AppStateStatus = AppState.currentState;
  let backgroundEnteredAt: number | null = null;

  // Listen for app state changes
  _appStateSubscription = AppState.addEventListener("change", async (nextState) => {
    if (
      (lastAppState === "background" || lastAppState === "inactive") &&
      nextState === "active" &&
      backgroundEnteredAt !== null
    ) {
      const bgDurationMs = Date.now() - backgroundEnteredAt;
      // If we were in background for between 5 seconds and 15 minutes,
      // we may have just finished a call
      if (bgDurationMs > 5000 && bgDurationMs < 15 * 60 * 1000) {
        // Small delay for Cube ACR to finish saving the recording
        setTimeout(() => runPostCallSync(), 5000);
      }
      backgroundEnteredAt = null;
    }

    if (nextState === "background" || nextState === "inactive") {
      backgroundEnteredAt = Date.now();
    }

    lastAppState = nextState;
  });

  // Poll every 90 seconds while app is active (catches cases where signal file was written)
  _pollingTimer = setInterval(async () => {
    if (AppState.currentState !== "active") return;
    const shouldSync = await checkAndTriggerPostCallSync();
    if (shouldSync) {
      runPostCallSync();
    }
  }, 90 * 1000);

  return () => {
    _appStateSubscription?.remove();
    _appStateSubscription = null;
    if (_pollingTimer) {
      clearInterval(_pollingTimer);
      _pollingTimer = null;
    }
  };
}
