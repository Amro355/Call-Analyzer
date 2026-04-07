import { useSyncCalls, useGetDevices } from "@workspace/api-client-react";
import { Feather } from "@expo/vector-icons";
import React, { useState } from "react";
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
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";

import { useColors } from "@/hooks/useColors";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(h / 24);
  if (d > 0) return `منذ ${d} يوم`;
  if (h > 0) return `منذ ${h} ساعة`;
  const m = Math.floor((diff % 3600000) / 60000);
  return `منذ ${m} دقيقة`;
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

export default function SyncScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [deviceName, setDeviceName] = useState("هاتفي الأندرويد");
  const [ownerName, setOwnerName] = useState("");
  const [lastResult, setLastResult] = useState<{ synced: number; firstCallers: number } | null>(null);
  const syncCalls = useSyncCalls();
  const { data: devices } = useGetDevices();
  const qc = useQueryClient();

  const deviceId = `mobile_demo_${Platform.OS}`;

  const handleSync = async () => {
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
            Alert.alert("خطأ", "فشلت المزامنة. تحقق من الاتصال بالإنترنت.");
          }
        },
      }
    );
  };

  const s = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: {
      padding: 16,
      paddingTop: Platform.OS === "web" ? 67 + 16 : 16,
      paddingBottom: insets.bottom + 100,
    },
    card: {
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      padding: 16,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    cardTitle: {
      fontSize: 15,
      fontWeight: "600" as const,
      color: colors.foreground,
      marginBottom: 12,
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
    syncBtn: {
      backgroundColor: colors.primary,
      borderRadius: colors.radius,
      paddingVertical: 14,
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "center",
      gap: 8,
      marginBottom: 16,
    },
    syncBtnText: {
      fontSize: 16,
      fontWeight: "600" as const,
      color: colors.primaryForeground,
    },
    successCard: {
      backgroundColor: colors.incoming + "12",
      borderRadius: colors.radius,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.incoming + "30",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 16,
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
      padding: 14,
      borderWidth: 1,
      borderColor: colors.primary + "20",
      flexDirection: "row",
      gap: 10,
      alignItems: "flex-start",
    },
    infoText: { fontSize: 12, color: colors.accentForeground, flex: 1, lineHeight: 18 },
  });

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      <View style={s.card}>
        <Text style={s.cardTitle}>إعدادات الجهاز</Text>
        <Text style={s.label}>اسم الجهاز</Text>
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

      <TouchableOpacity
        style={[s.syncBtn, syncCalls.isPending && { opacity: 0.7 }]}
        onPress={handleSync}
        disabled={syncCalls.isPending}
        testID="sync-btn"
        activeOpacity={0.8}
      >
        <Feather
          name={syncCalls.isPending ? "loader" : "refresh-cw"}
          size={20}
          color={colors.primaryForeground}
        />
        <Text style={s.syncBtnText}>
          {syncCalls.isPending ? "جارٍ المزامنة..." : "مزامنة المكالمات"}
        </Text>
      </TouchableOpacity>

      {lastResult && (
        <View style={s.successCard} testID="sync-result">
          <Feather name="check-circle" size={24} color={colors.incoming} />
          <View>
            <Text style={s.successText}>تمت المزامنة بنجاح</Text>
            <Text style={s.successSub}>
              {lastResult.synced} مكالمة · {lastResult.firstCallers} متصل جديد
            </Text>
          </View>
        </View>
      )}

      <View style={s.infoCard}>
        <Feather name="info" size={16} color={colors.accentForeground} />
        <Text style={s.infoText}>
          هذا الزر يرسل بيانات تجريبية. في التطبيق الكامل، يتم قراءة سجل المكالمات الحقيقي من الجهاز وإرساله تلقائياً.
        </Text>
      </View>

      {(devices?.length ?? 0) > 0 && (
        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.cardTitle}>الأجهزة المتصلة ({devices!.length})</Text>
          {devices!.map((device) => (
            <View key={device.device_id} style={s.deviceRow} testID={`device-${device.id}`}>
              <View style={s.deviceIcon}>
                <Feather name="smartphone" size={17} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.deviceName} numberOfLines={1}>
                  {device.device_name ?? "جهاز غير معروف"}
                </Text>
                <Text style={s.deviceMeta}>
                  {device.last_sync ? timeAgo(device.last_sync) : "لم تتم المزامنة"}
                </Text>
              </View>
              <Text style={s.deviceCount}>{device.call_count}</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
