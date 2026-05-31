import { Feather } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import { setBaseUrl } from "@workspace/api-client-react";
import React, { useEffect, useState } from "react";
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import axios from "axios";

import { useColors } from "@/hooks/useColors";
import {
  SERVER_URL_KEY,
  DEVICE_NAME_KEY,
  OWNER_NAME_KEY,
  getDeviceId,
  requestCallLogPermission,
} from "../../lib/callSync";
import { saveNativeConfig } from "../../modules/foreground-service";

export default function SetupScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  const [serverUrl, setServerUrl] = useState("");
  const [deviceName, setDeviceName] = useState(Device.modelName ?? "Android Device");
  const [ownerName, setOwnerName] = useState("");
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<"idle" | "ok" | "fail">("idle");
  const [permissionStatus, setPermissionStatus] = useState<"idle" | "granted" | "denied">("idle");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    async function load() {
      const [url, device, owner] = await Promise.all([
        AsyncStorage.getItem(SERVER_URL_KEY),
        AsyncStorage.getItem(DEVICE_NAME_KEY),
        AsyncStorage.getItem(OWNER_NAME_KEY),
      ]);
      if (url) setServerUrl(url);
      if (device) setDeviceName(device);
      if (owner) setOwnerName(owner);
    }
    load();
  }, []);

  async function testConnection() {
    const url = serverUrl.trim();
    if (!url) {
      Alert.alert("خطأ", "أدخل رابط الخادم أولاً");
      return;
    }
    setTesting(true);
    setTestStatus("idle");
    try {
      const res = await axios.get(`${url.replace(/\/$/, "")}/api/healthz`, { timeout: 8000 });
      setTestStatus(res.status === 200 ? "ok" : "fail");
    } catch {
      setTestStatus("fail");
    } finally {
      setTesting(false);
    }
  }

  async function requestPermission() {
    const granted = await requestCallLogPermission();
    setPermissionStatus(granted ? "granted" : "denied");
    if (granted && Platform.OS !== "web") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  }

  async function saveSettings() {
    const url = serverUrl.trim().replace(/\/$/, "");
    const finalDeviceName = deviceName.trim() || (Device.modelName ?? "Android Device");
    const finalOwnerName = ownerName.trim();
    await Promise.all([
      AsyncStorage.setItem(SERVER_URL_KEY, url),
      AsyncStorage.setItem(DEVICE_NAME_KEY, finalDeviceName),
      AsyncStorage.setItem(OWNER_NAME_KEY, finalOwnerName),
    ]);
    if (url) setBaseUrl(url);
    // Push the new values into native SharedPreferences immediately so the
    // Kotlin BroadcastReceivers (CallEndReceiver, BootReceiver) can use them
    // without needing the JS bridge to be running.
    saveNativeConfig(url, getDeviceId(), finalDeviceName, finalOwnerName);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
    if (Platform.OS !== "web") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  }

  const s = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: {
      padding: 16,
      paddingTop: Platform.OS === "web" ? 67 + 16 : 16,
      paddingBottom: insets.bottom + 100,
    },
    section: {
      fontSize: 11,
      fontWeight: "700" as const,
      color: colors.mutedForeground,
      textTransform: "uppercase",
      letterSpacing: 0.8,
      marginBottom: 8,
      marginTop: 16,
    },
    card: {
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      padding: 16,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    label: { fontSize: 12, color: colors.mutedForeground, marginBottom: 6 },
    hint: { fontSize: 11, color: colors.mutedForeground, marginBottom: 10, fontStyle: "italic" as const },
    input: {
      backgroundColor: colors.background,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.foreground,
      marginBottom: 10,
      textAlign: "right" as const,
    },
    row: { flexDirection: "row" as const, gap: 8, marginBottom: 10 },
    testBtn: {
      flex: 1,
      borderWidth: 1.5,
      borderColor: colors.border,
      borderRadius: 8,
      paddingVertical: 10,
      alignItems: "center" as const,
      flexDirection: "row" as const,
      justifyContent: "center" as const,
      gap: 6,
    },
    testBtnText: { fontSize: 13, color: colors.foreground, fontWeight: "500" as const },
    permBtn: {
      backgroundColor: colors.primary + "18",
      borderRadius: colors.radius,
      paddingVertical: 12,
      alignItems: "center" as const,
      flexDirection: "row" as const,
      justifyContent: "center" as const,
      gap: 8,
      borderWidth: 1,
      borderColor: colors.primary + "30",
    },
    permBtnText: { fontSize: 14, color: colors.primary, fontWeight: "600" as const },
    saveBtn: {
      backgroundColor: colors.primary,
      borderRadius: colors.radius,
      paddingVertical: 14,
      alignItems: "center" as const,
      flexDirection: "row" as const,
      justifyContent: "center" as const,
      gap: 8,
      marginTop: 16,
    },
    saveBtnText: { fontSize: 16, fontWeight: "700" as const, color: colors.primaryForeground },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      fontSize: 11,
      fontWeight: "600" as const,
    },
    infoBox: {
      backgroundColor: colors.accent,
      borderRadius: colors.radius,
      padding: 12,
      flexDirection: "row" as const,
      gap: 8,
      alignItems: "flex-start" as const,
      borderWidth: 1,
      borderColor: colors.primary + "20",
    },
    infoText: { fontSize: 12, color: colors.accentForeground, flex: 1, lineHeight: 18 },
  });

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      <Text style={s.section}>إعداد الخادم</Text>
      <View style={s.card}>
        <Text style={s.label}>رابط الخادم (Server URL)</Text>
        <TextInput
          style={s.input}
          value={serverUrl}
          onChangeText={(v) => { setServerUrl(v); setTestStatus("idle"); }}
          placeholder="https://your-server.replit.app"
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          testID="server-url-input"
        />
        <View style={s.row}>
          <TouchableOpacity
            style={[s.testBtn, testing && { opacity: 0.6 }]}
            onPress={testConnection}
            disabled={testing}
            testID="test-connection-btn"
          >
            <Feather
              name={testStatus === "ok" ? "check-circle" : testStatus === "fail" ? "x-circle" : "wifi"}
              size={16}
              color={testStatus === "ok" ? "#22c55e" : testStatus === "fail" ? "#ef4444" : colors.foreground}
            />
            <Text style={[s.testBtnText, testStatus === "ok" && { color: "#22c55e" }, testStatus === "fail" && { color: "#ef4444" }]}> 
              {testing ? "جارٍ الاتصال..." : testStatus === "ok" ? "الاتصال ناجح" : testStatus === "fail" ? "فشل الاتصال" : "اختبار الاتصال"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <Text style={s.section}>إعدادات الجهاز</Text>
      <View style={s.card}>
        <Text style={s.label}>اسم الجهاز</Text>
        {Device.modelName && (
          <Text style={s.hint}>الجهاز المكتشف تلقائياً: {Device.modelName}</Text>
        )}
        <TextInput
          style={s.input}
          value={deviceName}
          onChangeText={setDeviceName}
          placeholder="مثال: هاتف أحمد"
          placeholderTextColor={colors.mutedForeground}
          testID="device-name-input"
        />
        <Text style={s.label}>اسم المالك (اختياري)</Text>
        <TextInput
          style={s.input}
          value={ownerName}
          onChangeText={setOwnerName}
          placeholder="مثال: أحمد محمد"
          placeholderTextColor={colors.mutedForeground}
          testID="owner-name-input"
        />
      </View>

      <Text style={s.section}>صلاحية سجل المكالمات</Text>
      <View style={s.card}>
        <View style={s.infoBox}>
          <Feather name="info" size={14} color={colors.accentForeground} />
          <Text style={s.infoText}>
            {Platform.OS === "android"
              ? "يحتاج التطبيق إلى صلاحية READ_CALL_LOG لقراءة سجل المكالمات. هذه الصلاحية تتطلب نسخة تطوير (Dev Build) أو APK مخصص، وليس Expo Go."
              : "قراءة سجل المكالمات متاحة على Android فقط."}
          </Text>
        </View>
        {Platform.OS === "android" && (
          <TouchableOpacity
            style={[s.permBtn, { marginTop: 10 }]}
            onPress={requestPermission}
            testID="request-permission-btn"
          >
            <Feather
              name={permissionStatus === "granted" ? "check-circle" : permissionStatus === "denied" ? "x-circle" : "lock"}
              size={18}
              color={permissionStatus === "granted" ? "#22c55e" : permissionStatus === "denied" ? "#ef4444" : colors.primary}
            />
            <Text style={[
              s.permBtnText,
              permissionStatus === "granted" && { color: "#22c55e" },
              permissionStatus === "denied" && { color: "#ef4444" },
            ]}>
              {permissionStatus === "granted" ? "تم منح الصلاحية" : permissionStatus === "denied" ? "تم رفض الصلاحية" : "طلب صلاحية سجل المكالمات"}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <TouchableOpacity
        style={[s.saveBtn, saved && { backgroundColor: "#22c55e" }]}
        onPress={saveSettings}
        testID="save-setup-btn"
        activeOpacity={0.8}
      >
        <Feather name={saved ? "check" : "save"} size={20} color={colors.primaryForeground} />
        <Text style={s.saveBtnText}>{saved ? "تم الحفظ ✓" : "حفظ الإعداد"}</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
