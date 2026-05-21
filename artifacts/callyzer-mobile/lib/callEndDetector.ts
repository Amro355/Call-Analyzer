import { AppState, type AppStateStatus } from "react-native";
import { syncCallLog } from "./callSync";
import { uploadLatestRecording, isAutoscanEnabled } from "./recordingsWatcher";

let _appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
let _syncInProgress = false;

async function runPostCallSync(): Promise<void> {
  if (_syncInProgress) return;
  _syncInProgress = true;
  try {
    // 1. Sync call log and capture the call_id of the most recently logged call
    const syncResult = await syncCallLog();
    const latestCallId = syncResult.latestCallId;

    // 2. Upload the latest recording and link it to the call record
    if (await isAutoscanEnabled()) {
      await uploadLatestRecording(latestCallId);
    }
  } catch (err) {
    console.warn("[callEndDetector] post-call sync error:", err);
  } finally {
    _syncInProgress = false;
  }
}

export function startCallEndMonitoring(): () => void {
  let lastAppState: AppStateStatus = AppState.currentState;
  let backgroundEnteredAt: number | null = null;

  _appStateSubscription = AppState.addEventListener("change", (nextState) => {
    const comingFromBackground =
      (lastAppState === "background" || lastAppState === "inactive") &&
      nextState === "active";

    if (comingFromBackground && backgroundEnteredAt !== null) {
      const bgDurationMs = Date.now() - backgroundEnteredAt;
      // Trigger only when background window is 5s–15min (likely just finished a call)
      if (bgDurationMs >= 5_000 && bgDurationMs <= 15 * 60_000) {
        // 5-second delay to allow Cube ACR to finish saving the recording
        setTimeout(runPostCallSync, 5_000);
      }
      backgroundEnteredAt = null;
    }

    if (nextState === "background" || nextState === "inactive") {
      backgroundEnteredAt = Date.now();
    }

    lastAppState = nextState;
  });

  return () => {
    _appStateSubscription?.remove();
    _appStateSubscription = null;
  };
}
