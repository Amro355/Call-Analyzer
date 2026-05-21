import { AppState, type AppStateStatus } from "react-native";
import { syncCallLog } from "./callSync";
import { uploadLatestRecording, isAutoscanEnabled, scanAndUploadNewRecordings } from "./recordingsWatcher";

let _appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
let _syncInProgress = false;

async function runPostCallSync(): Promise<void> {
  if (_syncInProgress) return;
  _syncInProgress = true;
  try {
    await syncCallLog();
    if (await isAutoscanEnabled()) {
      // Upload the single latest recording immediately (real-time path)
      await uploadLatestRecording();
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
      // Only trigger if background duration is between 5s and 15 min
      // (too short = screen off, too long = unrelated background session)
      if (bgDurationMs >= 5_000 && bgDurationMs <= 15 * 60_000) {
        // 5-second delay to allow Cube ACR to finish saving the file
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
