import { Platform } from "react-native";

type NativeFgService = {
  start: () => void;
  stop: () => void;
  updateStatus: (text: string) => void;
  showNewCallerNotification: (phone: string, summary: string) => void;
  saveConfig: (serverUrl: string, deviceId: string, deviceName: string, ownerName: string) => void;
};

let _native: NativeFgService | null = null;

if (Platform.OS === "android") {
  try {
    const { requireNativeModule } = require("expo-modules-core");
    _native = requireNativeModule("CallMonitorForegroundService") as NativeFgService;
  } catch {
    _native = null;
  }
}

export const isForegroundServiceAvailable: boolean = _native !== null;

export function startForegroundService(): void {
  _native?.start();
}

export function stopForegroundService(): void {
  _native?.stop();
}

export function updateForegroundServiceStatus(text: string): void {
  _native?.updateStatus(text);
}

export function showNewCallerNotification(phone: string, summary: string): void {
  _native?.showNewCallerNotification(phone, summary);
}

/**
 * Persist server URL, device ID, device name, and owner name into Android
 * SharedPreferences so the native-only Kotlin code (NativeSync, CallEndReceiver,
 * BootReceiver) can sync call logs even when the app process is completely dead.
 *
 * Call this once on app startup and whenever the server URL or owner name changes.
 */
export function saveNativeConfig(
  serverUrl: string,
  deviceId: string,
  deviceName: string,
  ownerName: string,
): void {
  _native?.saveConfig?.(serverUrl, deviceId, deviceName, ownerName);
}
