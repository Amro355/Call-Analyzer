import { useSyncCalls, useGetDevices, setBaseUrl } from "@workspace/api-client-react";
import { Feather } from "@expo/vector-icons";
import React, { useState, useEffect } from "react";
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import * as Device from "expo-device";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { useColors } from "@/hooks/useColors";
import { SERVER_URL_KEY } from "../_layout";

const DEVICE_NAME_KEY = "callyzer_device_name";
const OWNER_NAME_KEY = "callyzer_owner_name";
const AUTO_SYNC_KEY = "callyzer_auto_sync";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(h / 24);
  if (d > 0) return `منذ ${d} يوم`;
  if (h > 0) return `منذ ${h} ساعة`;
  const m = Math.floor((diff % 3600000) / 60000);
  return m === 0 ? "الآن" : `منذ ${m} دقيقة`;
}

const DEMO_CALLS = [
  {
    call_id: `demo_${Date.now()}_1`,
    phone: "0501234567",
    caller_name: "عميل تجريبي",
    type: "INCOMING" as const,
    duration: 180,
    timestamp: new Date(Date.now() - 60000 * 10).toISOString(),
  },
  {
    call_id: `demo_${Date.now()}_2`,
    phone: "0509876543",
    caller_name: null,
    type: "MISSED" as const,
    duration: 0,
    timestamp: new Date(Date.now() - 60000 * 30).toISOString(),
  },
  {
    call_id: `demo_${Date.now()}_3`,
    phone: "0555000111",
    caller_name: "محمد أحمد",
    type: "OUTGOING" as const,
    duration: 95,
    timestamp: new Date(Date.now() - 60000 * 60).toISOString(),
  },
];

export default function SetupScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();

  const deviceDefault = Device.modelName ?? "هاتفي الأندرويد";
  const [deviceName, setDeviceName] = useState(deviceDefault);
  const [ownerName, setOwnerName] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [autoSync, setAutoSync] = useState(false);
  const [lastResult, setLastResult] = useState<{ synced: number; firstCallers: number } | null>(null);
  const [settingsSaved, setSettingsSaved] = useState(false);

  const syncCalls = useSyncCalls();
  const { data: devices } = useGetDevices();

  const deviceId = `mobile_${Platform.OS}_${Device.modelName?.replace(/\s/g, "_") ?? "unknown"}`;

  // Load saved settings from AsyncStorage on mount
  useEffect(() => {
    async function loadSettings() {
      const [savedDevice, savedOwner, savedUrl, savedAutoSync] = await Promise.all([
        AsyncStorage.getItem(DEVICE_NAME_KEY),
        AsyncStorage.getItem(OWNER_NAME_KEY),
        AsyncStorage.getItem(SERVER_URL_KEY),
        AsyncStorage.getItem(AUTO_SYNC_KEY),
      ]);
      if (savedDevice) setDeviceName(savedDevice);
      if (savedOwner) setOwnerName(savedOwner);
      if (savedUrl) setServerUrl(savedUrl);
      if (savedAutoSync) setAutoSync(savedAutoSync === "true");
    }
    loadSettings();
  }, []);

  async function saveSettings() {
    await Promise.all([
      AsyncStorage.setItem(DEVICE_NAME_KEY, deviceName),
      AsyncStorage.setItem(OWNER_NAME_KEY, ownerName),
      AsyncStorage.setItem(AUTO_SYNC_KEY, String(autoSync)),
    ]);

    if (serverUrl.trim()) {
      const cleanUrl = serverUrl.trim().replace(/\/$/, "");
      await AsyncStorage.setItem(SERVER_URL_KEY, cleanUrl);
      setBaseUrl(cleanUrl);
    }

    setSettingsSaved(true);
    setTimeout(() => setSettingsSaved(false), 2500);

    if (Platform.OS !== "web") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  }

  async function clearAllData() {
    if (Platform.OS !== "web") {
      Alert.alert(
        "مسح البيانات",
        "هل أنت متأكد من مسح جميع إعدادات التطبيق؟",
        [
          { text: "إلغاء", style: "cancel" },
          {
            text: "مسح",
            style: "destructive",
            onPress: async () => {
              await AsyncStorage.multiRemove([
                DEVICE_NAME_KEY,
                OWNER_NAME_KEY,
                SERVER_URL_KEY,
                AUTO_SYNC_KEY,
              ]);
              setDeviceName(deviceDefault);
              setOwnerName("");
              setServerUrl("");
              setAutoSync(false);
              qc.clear();
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            },
          },
        ],
      );
    }
  }

  const handleSync = () => {
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }

    syncCalls.mutate(
      {
        data: {
          device_id: deviceId,
          device_name: deviceName,
          owner_name: ownerName || null,
          phone_number: null,
          calls: DEMO_CALLS.map((c) => ({
            ...c,
            call_id: `${c.call_id}_${Date.now()}`,
          })),
        },
      },
      {
        onSuccess: (res) => {
          setLastResult({ synced: res.synced, firstCallers: res.firstCallers });
          qc.invalidateQueries();
          if (Platform.OS !== "web") {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        },
        onError: () => {
          if (Platform.OS !== "web") {
            Alert.alert("خطأ", "فشلت المزامنة. تحقق من إعدادات الخادم.");
          }
        },
      },
    );
  };

  const s = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: {
      padding: 16,
      paddingTop: Platform.OS === "web" ? 67 + 16 : 16,
      paddingBottom: insets.bottom + 100,
    },
    sectionTitle: {
      fontSize: 12,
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
      marginBottom: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    label: {
      fontSize: 12,
      color: colors.mutedForeground,
      marginBottom: 6,
    },
    input: {
      backgroundColor: colors.background,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.foreground,
      marginBottom: 12,
      textAlign: "right",
    },
    deviceHint: {
      fontSize: 11,
      color: colors.mutedForeground,
      marginBottom: 10,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 8,
    },
    rowLabel: {
      fontSize: 14,
      color: colors.foreground,
    },
    rowSub: {
      fontSize: 11,
      color: colors.mutedForeground,
      marginTop: 2,
    },
    saveBtn: {
      backgroundColor: colors.primary,
      borderRadius: colors.radius,
      paddingVertical: 13,
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "center",
      gap: 8,
      marginBottom: 12,
    },
    saveBtnText: {
      fontSize: 15,
      fontWeight: "600" as const,
      color: colors.primaryForeground,
    },
    syncBtn: {
      borderWidth: 1.5,
      borderColor: colors.primary,
      borderRadius: colors.radius,
      paddingVertical: 13,
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "center",
      gap: 8,
      marginBottom: 12,
    },
    syncBtnText: {
      fontSize: 15,
      fontWeight: "600" as const,
      color: colors.primary,
    },
    dangerBtn: {
      borderWidth: 1.5,
      borderColor: "#ef4444",
      borderRadius: colors.radius,
      paddingVertical: 11,
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "center",
      gap: 8,
    },
    dangerBtnText: {
      fontSize: 14,
      fontWeight: "600" as const,
      color: "#ef4444",
    },
    successCard: {
      backgroundColor: colors.incoming + "12",
      borderRadius: colors.radius,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.incoming + "30",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 12,
    },
    successText: { fontSize: 14, color: colors.incoming, fontWeight: "600" as const },
    successSub: { fontSize: 12, color: colors.mutedForeground, marginTop: 2 },
    deviceRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 10,
    },
    deviceIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.primary + "18",
      alignItems: "center",
      justifyContent: "center",
    },
    deviceName: { fontSize: 13, fontWeight: "600" as const, color: colors.foreground },
    deviceMeta: { fontSize: 11, color: colors.mutedForeground, marginTop: 2 },
    deviceCount: { fontSize: 13, fontWeight: "700" as const, color: colors.primary, marginLeft: "auto" as never },
    infoCard: {
      backgroundColor: colors.accent,
      borderRadius: colors.radius,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.primary + "20",
      flexDirection: "row",
      gap: 10,
      alignItems: "flex-start",
      marginBottom: 12,
    },
    infoText: { fontSize: 12, color: colors.accentForeground, flex: 1, lineHeight: 18 },
  });

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      {/* Server Configuration */}
      <Text style={s.sectionTitle}>إعداد الخادم</Text>
      <View style={s.card}>
        <Text style={s.label}>رابط الخادم (Server URL)</Text>
        <TextInput
          style={s.input}
          value={serverUrl}
          onChangeText={setServerUrl}
          placeholder="https://your-server.replit.app"
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          testID="server-url-input"
        />
      </View>

      {/* Device Settings */}
      <Text style={s.sectionTitle}>إعدادات الجهاز</Text>
      <View style={s.card}>
        <Text style={s.label}>اسم الجهاز</Text>
        {Device.modelName && (
          <Text style={s.deviceHint}>
            الجهاز المكتشف: {Device.modelName}
          </Text>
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

      {/* Auto Sync */}
      <Text style={s.sectionTitle}>المزامنة التلقائية</Text>
      <View style={s.card}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.rowLabel}>تفعيل المزامنة التلقائية</Text>
            <Text style={s.rowSub}>مزامنة المكالمات تلقائياً في الخلفية</Text>
          </View>
          <Switch
            value={autoSync}
            onValueChange={setAutoSync}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={colors.primaryForeground}
            testID="auto-sync-toggle"
          />
        </View>
      </View>

      {/* Save Settings button */}
      <TouchableOpacity
        style={s.saveBtn}
        onPress={saveSettings}
        testID="save-settings-btn"
        activeOpacity={0.8}
      >
        <Feather name={settingsSaved ? "check" : "save"} size={18} color={colors.primaryForeground} />
        <Text style={s.saveBtnText}>
          {settingsSaved ? "تم الحفظ ✓" : "حفظ الإعدادات"}
        </Text>
      </TouchableOpacity>

      {/* Manual Sync */}
      <Text style={s.sectionTitle}>المزامنة اليدوية</Text>
      <View style={s.infoCard}>
        <Feather name="info" size={14} color={colors.accentForeground} />
        <Text style={s.infoText}>
          يرسل هذا الزر بيانات تجريبية. في النسخة الكاملة يتم قراءة سجل المكالمات الحقيقي من الجهاز.
        </Text>
      </View>

      <TouchableOpacity
        style={[s.syncBtn, syncCalls.isPending && { opacity: 0.6 }]}
        onPress={handleSync}
        disabled={syncCalls.isPending}
        testID="sync-btn"
        activeOpacity={0.8}
      >
        <Feather
          name={syncCalls.isPending ? "loader" : "refresh-cw"}
          size={18}
          color={colors.primary}
        />
        <Text style={s.syncBtnText}>
          {syncCalls.isPending ? "جارٍ المزامنة..." : "مزامنة المكالمات الآن"}
        </Text>
      </TouchableOpacity>

      {lastResult && (
        <View style={s.successCard} testID="sync-result">
          <Feather name="check-circle" size={22} color={colors.incoming} />
          <View>
            <Text style={s.successText}>تمت المزامنة بنجاح</Text>
            <Text style={s.successSub}>
              {lastResult.synced} مكالمة · {lastResult.firstCallers} متصل جديد
            </Text>
          </View>
        </View>
      )}

      {/* Connected Devices */}
      {(devices?.length ?? 0) > 0 && (
        <>
          <Text style={s.sectionTitle}>الأجهزة المتصلة ({devices!.length})</Text>
          <View style={s.card}>
            {devices!.map((device) => (
              <View key={device.device_id} style={s.deviceRow} testID={`device-${device.id}`}>
                <View style={s.deviceIcon}>
                  <Feather name="smartphone" size={16} color={colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.deviceName} numberOfLines={1}>
                    {device.device_name ?? "جهاز غير معروف"}
                  </Text>
                  <Text style={s.deviceMeta}>
                    {device.owner_name ? `${device.owner_name} · ` : ""}
                    {device.last_sync ? timeAgo(device.last_sync) : "لم تتم المزامنة"}
                  </Text>
                </View>
                <Text style={s.deviceCount}>{device.call_count}</Text>
              </View>
            ))}
          </View>
        </>
      )}

      {/* Danger Zone */}
      <Text style={s.sectionTitle}>منطقة الخطر</Text>
      <TouchableOpacity
        style={s.dangerBtn}
        onPress={clearAllData}
        testID="clear-data-btn"
        activeOpacity={0.8}
      >
        <Feather name="trash-2" size={16} color="#ef4444" />
        <Text style={s.dangerBtnText}>مسح جميع إعدادات التطبيق</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
