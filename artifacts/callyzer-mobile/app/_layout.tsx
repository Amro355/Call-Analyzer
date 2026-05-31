import "../lib/backgroundSync";
import { startCallEndMonitoring, CALL_MONITOR_ENABLED_KEY } from "../lib/callEndDetector";
import { syncDeviceContacts, LAST_CONTACT_SYNC_KEY } from "../lib/contactSync";
import { scanAndUploadNewRecordings, isAutoscanEnabled } from "../lib/recordingsWatcher";
import { syncCallLog, LAST_SYNC_TS_KEY, getDeviceId, DEVICE_NAME_KEY, OWNER_NAME_KEY } from "../lib/callSync";
import { saveNativeConfig } from "../modules/foreground-service";
import { AppState } from "react-native";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { Feather, MaterialCommunityIcons, Ionicons } from "@expo/vector-icons";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { setBaseUrl } from "@workspace/api-client-react";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SERVER_URL_KEY } from "../lib/callSync";

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

function RootLayoutNav() {
  const router = useRouter();

  useEffect(() => {
    const handleUrl = (url: string) => {
      try {
        const parsed = Linking.parse(url);
        if (parsed.queryParams?.first_only === "true") {
          router.push("/(tabs)/calls?first_only=true");
        }
      } catch {
        // ignore malformed URLs
      }
    };

    Linking.getInitialURL().then((url) => {
      if (url) handleUrl(url);
    });

    const sub = Linking.addEventListener("url", ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, [router]);

  return (
    <Stack screenOptions={{ headerBackTitle: "Back" }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="call/[id]" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  useEffect(() => {
    let stop: (() => void) | null = null;
    // Respect user's monitoring toggle — default enabled on first install
    AsyncStorage.getItem(CALL_MONITOR_ENABLED_KEY).then((v) => {
      const enabled = v === null ? true : v === "true"; // default: enabled
      if (enabled) {
        stop = startCallEndMonitoring();
      }
    });

    // Auto-sync contacts on startup if not synced in the last 24 hours
    // This ensures contacts are in the server before first call is analyzed
    AsyncStorage.getItem(LAST_CONTACT_SYNC_KEY).then((lastSyncTs) => {
      const lastSync = lastSyncTs ? parseInt(lastSyncTs) : 0;
      const oneDayMs = 24 * 60 * 60 * 1000;
      if (Date.now() - lastSync > oneDayMs) {
        syncDeviceContacts().catch(() => {/* silent - permissions may not be granted yet */});
      }
    });

    // Sync call log on startup (if it's been more than 5 minutes since last sync).
    // BackgroundFetch alone is too unreliable on Android — this ensures data is
    // always fresh when the user opens the app.
    const runCallSyncIfStale = () => {
      AsyncStorage.getItem(LAST_SYNC_TS_KEY).then((lastTs) => {
        const lastSync = lastTs ? parseInt(lastTs) : 0;
        const fiveMinMs = 5 * 60 * 1000;
        if (Date.now() - lastSync > fiveMinMs) {
          syncCallLog().catch(() => {/* silent — no permission or network */});
        }
      });
    };
    runCallSyncIfStale();

    // Run an immediate recordings scan on app startup if autoscan is enabled
    // so any new recordings made while the app was closed get uploaded right away.
    const runScanIfEnabled = () => {
      isAutoscanEnabled().then((enabled) => {
        if (enabled) scanAndUploadNewRecordings({ waitForAnalysis: false }).catch(() => {/* silent */});
      });
    };
    runScanIfEnabled();

    // Also sync + scan whenever the app returns to the foreground.
    const appSub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        runCallSyncIfStale();
        runScanIfEnabled();
      }
    });

    return () => { stop?.(); appSub.remove(); };
  }, []);

  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    ...Feather.font,
    ...MaterialCommunityIcons.font,
    ...Ionicons.font,
  });
  const [urlReady, setUrlReady] = useState(false);

  useEffect(() => {
    async function initServerUrl() {
      try {
        const [stored, deviceName, ownerName] = await Promise.all([
          AsyncStorage.getItem(SERVER_URL_KEY),
          AsyncStorage.getItem(DEVICE_NAME_KEY),
          AsyncStorage.getItem(OWNER_NAME_KEY),
        ]);
        // EXPO_PUBLIC_API_URL takes priority (for external/Ubuntu servers).
        // Falls back to EXPO_PUBLIC_DOMAIN for Replit dev/staging.
        const defaultUrl =
          process.env.EXPO_PUBLIC_API_URL ??
          `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
        const resolvedUrl = stored ?? defaultUrl;
        setBaseUrl(resolvedUrl);
        // Push URL + device identity into native SharedPreferences so the
        // Kotlin BroadcastReceivers can sync even when the JS bridge is dead.
        saveNativeConfig(
          resolvedUrl,
          getDeviceId(),
          deviceName ?? "",
          ownerName ?? "",
        );
      } catch {
        const defaultUrl =
          process.env.EXPO_PUBLIC_API_URL ??
          `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
        setBaseUrl(defaultUrl);
        saveNativeConfig(defaultUrl, getDeviceId(), "", "");
      } finally {
        setUrlReady(true);
      }
    }
    initServerUrl();
  }, []);

  useEffect(() => {
    if ((fontsLoaded || fontError) && urlReady) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError, urlReady]);

  if ((!fontsLoaded && !fontError) || !urlReady) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView>
            <RootLayoutNav />
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
