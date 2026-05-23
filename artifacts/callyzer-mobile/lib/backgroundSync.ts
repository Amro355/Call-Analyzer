import * as BackgroundFetch from "expo-background-fetch";
import * as TaskManager from "expo-task-manager";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { syncCallLog } from "./callSync";
import { scanAndUploadNewRecordings, isAutoscanEnabled } from "./recordingsWatcher";

export const BACKGROUND_SYNC_TASK = "CALLYZER_BACKGROUND_SYNC";
export const BG_SYNC_ENABLED_KEY = "callyzer_bg_sync_enabled";
export const BG_SYNC_INTERVAL_KEY = "callyzer_bg_sync_interval";
export const LAST_BG_SYNC_KEY = "callyzer_last_bg_sync";

const IS_NATIVE = Platform.OS === "android" || Platform.OS === "ios";

if (IS_NATIVE) {
  TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
    try {
      const enabled = await AsyncStorage.getItem(BG_SYNC_ENABLED_KEY);
      if (enabled !== "true") {
        return BackgroundFetch.BackgroundFetchResult.NoData;
      }
      await syncCallLog();
      // Also auto-scan recordings folder if enabled.
      // Use waitForAnalysis:false so uploads finish quickly within Android's
      // background execution window (analysis continues server-side).
      if (await isAutoscanEnabled()) {
        try {
          await scanAndUploadNewRecordings({ waitForAnalysis: false });
        } catch {
          // ignore — recording scan failures shouldn't fail the whole sync
        }
      }
      await AsyncStorage.setItem(LAST_BG_SYNC_KEY, new Date().toISOString());
      return BackgroundFetch.BackgroundFetchResult.NewData;
    } catch {
      return BackgroundFetch.BackgroundFetchResult.Failed;
    }
  });
}

export async function registerBackgroundSync(intervalMinutes = 15): Promise<void> {
  if (!IS_NATIVE) return;
  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);
    if (isRegistered) {
      await BackgroundFetch.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
    }
    await BackgroundFetch.registerTaskAsync(BACKGROUND_SYNC_TASK, {
      minimumInterval: intervalMinutes * 60,
      stopOnTerminate: false,
      startOnBoot: true,
    });
    await AsyncStorage.setItem(BG_SYNC_ENABLED_KEY, "true");
    await AsyncStorage.setItem(BG_SYNC_INTERVAL_KEY, String(intervalMinutes));
  } catch (err) {
    throw new Error(`فشل تسجيل المزامنة التلقائية: ${String(err)}`);
  }
}

export async function unregisterBackgroundSync(): Promise<void> {
  await AsyncStorage.setItem(BG_SYNC_ENABLED_KEY, "false");
  if (!IS_NATIVE) return;
  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);
    if (isRegistered) {
      await BackgroundFetch.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
    }
  } catch {
    // ignore
  }
}

export async function isBackgroundSyncRegistered(): Promise<boolean> {
  if (!IS_NATIVE) return false;
  try {
    return TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);
  } catch {
    return false;
  }
}

export async function getLastBackgroundSyncTime(): Promise<string | null> {
  return AsyncStorage.getItem(LAST_BG_SYNC_KEY);
}
