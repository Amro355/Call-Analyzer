import { Platform } from "react-native";
import { EventEmitter, type Subscription } from "expo-modules-core";

export type PhoneCallState = "IDLE" | "OFFHOOK" | "RINGING";

let _emitter: EventEmitter | null = null;

if (Platform.OS === "android") {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { requireNativeModule } = require("expo-modules-core");
    const native = requireNativeModule("PhoneState");
    _emitter = new EventEmitter(native);
  } catch {
    _emitter = null;
  }
}

export const isNativePhoneStateAvailable: boolean = _emitter !== null;

export function addPhoneStateListener(
  listener: (state: PhoneCallState) => void,
): Subscription | null {
  if (!_emitter) return null;
  return _emitter.addListener<{ state: PhoneCallState }>(
    "onCallStateChange",
    ({ state }) => listener(state),
  );
}
