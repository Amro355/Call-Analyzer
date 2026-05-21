import { Platform } from "react-native";

type NativeFgService = {
  start: () => void;
  stop: () => void;
  updateStatus: (text: string) => void;
};

let _native: NativeFgService | null = null;

if (Platform.OS === "android") {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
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
