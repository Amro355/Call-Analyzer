import { useGetDashboard, useGetCalls, getGetCallsQueryKey } from "@workspace/api-client-react";
import { Feather } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";

import { useColors } from "@/hooks/useColors";
import { LAST_SYNC_TS_KEY } from "../../lib/callSync";
import { getLastBackgroundSyncTime } from "../../lib/backgroundSync";

function formatDuration(seconds: number): string {
  const total = Math.floor(seconds);
  if (total < 60) return `${total}ث`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s > 0 ? `${m}د ${s}ث` : `${m}د`;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (h > 24) return `${Math.floor(h / 24)}ي`;
  if (h > 0) return `${h}س`;
  return `${m}د`;
}

export default function HomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { data, isLoading, refetch, isFetching } = useGetDashboard();

  const incomingParams = { type: "INCOMING" as const, limit: 5 };
  const { data: incomingData } = useGetCalls(incomingParams, {
    query: { queryKey: getGetCallsQueryKey(incomingParams) },
  });

  const [lastSyncDisplay, setLastSyncDisplay] = useState<string | null>(null);
  useEffect(() => {
    async function loadSyncTime() {
      const [manual, bg] = await Promise.all([
        AsyncStorage.getItem(LAST_SYNC_TS_KEY),
        getLastBackgroundSyncTime(),
      ]);
      const manualMs = manual ? parseInt(manual) : 0;
      const bgMs = bg ? new Date(bg).getTime() : 0;
      const latest = Math.max(manualMs, bgMs);
      if (latest > 0) {
        setLastSyncDisplay(new Date(latest).toLocaleTimeString("ar"));
      }
    }
    loadSyncTime();
  }, []);

  const incomingCount = data?.callTypeDistribution?.incoming ?? 0;
  const totalToday = data?.totalCallsToday ?? 0;
  const incomingRate = totalToday > 0 ? Math.round((incomingCount / (data?.callTypeDistribution
    ? (incomingCount + (data.callTypeDistribution.outgoing ?? 0) + (data.callTypeDistribution.missed ?? 0) + (data.callTypeDistribution.rejected ?? 0))
    : 1)) * 100) : 0;

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingTop: Platform.OS === "web" ? 67 + 16 : 16,
        paddingBottom: insets.bottom + 100,
      }}
      refreshControl={
        <RefreshControl
          refreshing={isFetching && !isLoading}
          onRefresh={refetch}
          tintColor={colors.primary}
        />
      }
    >
      {/* ─── Hero: الواردة ─────────────────────────────── */}
      <View style={{ marginHorizontal: 16, marginBottom: 16 }}>
        <View
          style={{
            backgroundColor: colors.primary,
            borderRadius: 20,
            padding: 20,
            overflow: "hidden",
          }}
          testID="incoming-hero"
        >
          {/* decorative circles */}
          <View style={{
            position: "absolute", top: -30, left: -30,
            width: 120, height: 120, borderRadius: 60,
            backgroundColor: "rgba(255,255,255,0.06)",
          }} />
          <View style={{
            position: "absolute", bottom: -20, right: -10,
            width: 90, height: 90, borderRadius: 45,
            backgroundColor: "rgba(255,255,255,0.08)",
          }} />

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
            <View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <View style={{
                  backgroundColor: "rgba(255,255,255,0.15)",
                  borderRadius: 8, padding: 6,
                }}>
                  <Feather name="phone-incoming" size={18} color="#fff" />
                </View>
                <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.75)", fontWeight: "500" }}>
                  المكالمات الواردة
                </Text>
              </View>
              <Text style={{ fontSize: 52, fontWeight: "800", color: "#fff", lineHeight: 60 }}>
                {incomingCount}
              </Text>
              <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.65)", marginTop: 2 }}>
                إجمالي الواردة في السجل
              </Text>
            </View>

            <View style={{ alignItems: "flex-end", gap: 10 }}>
              <View style={{
                backgroundColor: "rgba(255,255,255,0.15)",
                borderRadius: 12, padding: 10, minWidth: 72, alignItems: "center",
              }}>
                <Text style={{ fontSize: 20, fontWeight: "700", color: "#fff" }}>{data?.totalCallsToday ?? 0}</Text>
                <Text style={{ fontSize: 10, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>اليوم</Text>
              </View>
              <View style={{
                backgroundColor: "rgba(255,255,255,0.15)",
                borderRadius: 12, padding: 10, minWidth: 72, alignItems: "center",
              }}>
                <Text style={{ fontSize: 20, fontWeight: "700", color: "#fff" }}>{incomingRate}%</Text>
                <Text style={{ fontSize: 10, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>من الكل</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => router.push("/(tabs)/calls")}
            style={{
              marginTop: 16,
              backgroundColor: "rgba(255,255,255,0.18)",
              borderRadius: 10,
              paddingVertical: 9,
              alignItems: "center",
              flexDirection: "row",
              justifyContent: "center",
              gap: 6,
            }}
            testID="view-incoming-btn"
          >
            <Text style={{ color: "#fff", fontSize: 13, fontWeight: "600" }}>عرض كل الواردة</Text>
            <Feather name="arrow-left" size={14} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      {/* ─── KPI row ──────────────────────────────────── */}
      <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 16, marginBottom: 16 }}>
        <SmallKpi
          label="الفائتة اليوم"
          value={String(data?.missedCallsToday ?? 0)}
          color={colors.missed}
          bg={colors.missed + "15"}
          icon="phone-missed"
          colors={colors}
        />
        <SmallKpi
          label="متصلون جدد"
          value={String(data?.newCallersToday ?? 0)}
          color={colors.outgoing}
          bg={colors.outgoing + "15"}
          icon="user-plus"
          colors={colors}
        />
        <SmallKpi
          label="متوسط المدة"
          value={formatDuration(data?.avgDuration ?? 0)}
          color={colors.primary}
          bg={colors.primary + "12"}
          icon="clock"
          colors={colors}
        />
      </View>

      {/* ─── حالة المزامنة ───────────────────────────── */}
      {lastSyncDisplay !== null && (
        <View style={{
          marginHorizontal: 16, marginBottom: 12,
          flexDirection: "row", alignItems: "center", gap: 6,
        }}
          testID="sync-status-bar"
        >
          <View style={{
            flexDirection: "row", alignItems: "center", gap: 5,
            backgroundColor: colors.primary + "12",
            borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5,
          }}>
            <Feather name="refresh-cw" size={11} color={colors.primary} />
            <Text style={{ fontSize: 11, color: colors.primary, fontWeight: "600" }}>
              آخر مزامنة: {lastSyncDisplay}
            </Text>
          </View>
        </View>
      )}

      {/* ─── آخر الواردة ─────────────────────────────── */}
      <View style={{ paddingHorizontal: 16, marginBottom: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.foreground }}>
            آخر الواردة
          </Text>
          <TouchableOpacity onPress={() => router.push("/(tabs)/calls")} testID="see-all-btn">
            <Text style={{ fontSize: 12, color: colors.primary, fontWeight: "500" }}>عرض الكل</Text>
          </TouchableOpacity>
        </View>

        {(incomingData?.calls?.length ?? 0) === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 30, backgroundColor: colors.card, borderRadius: colors.radius, borderWidth: 1, borderColor: colors.border }}>
            <Feather name="phone-incoming" size={30} color={colors.mutedForeground} />
            <Text style={{ fontSize: 13, color: colors.mutedForeground, marginTop: 8 }}>لا توجد مكالمات واردة</Text>
          </View>
        ) : (
          incomingData?.calls?.slice(0, 5).map((call, idx) => (
            <View
              key={call.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: colors.card,
                borderRadius: colors.radius,
                padding: 12,
                marginBottom: 8,
                borderWidth: 1.5,
                borderColor: idx === 0 ? colors.incoming + "50" : colors.border,
              }}
              testID={`incoming-${call.id}`}
            >
              <View style={{
                width: 42, height: 42, borderRadius: 12,
                backgroundColor: colors.incoming + "18",
                alignItems: "center", justifyContent: "center", marginLeft: 12,
              }}>
                <Feather name="phone-incoming" size={19} color={colors.incoming} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.foreground }} numberOfLines={1}>
                    {call.caller_name ?? call.phone}
                  </Text>
                  {call.is_first_call === 1 && (
                    <View style={{ backgroundColor: colors.primary, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 }}>
                      <Text style={{ fontSize: 9, fontWeight: "700", color: "#fff" }}>جديد</Text>
                    </View>
                  )}
                </View>
                <Text style={{ fontSize: 12, color: colors.mutedForeground, marginTop: 2 }}>
                  {call.phone} · {formatDuration(call.duration)}
                </Text>
              </View>
              <Text style={{ fontSize: 11, color: colors.mutedForeground }}>{timeAgo(call.timestamp)}</Text>
            </View>
          ))
        )}
      </View>

      {/* ─── آخر المكالمات (مختلطة) ───────────────────── */}
      <View style={{ paddingHorizontal: 16 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: colors.foreground, marginBottom: 10 }}>
          آخر المكالمات
        </Text>
        {data?.recentCalls?.slice(0, 10).map((call) => {
          const isIncoming = call.type === "INCOMING";
          const color = call.type === "INCOMING" ? colors.incoming
            : call.type === "OUTGOING" ? colors.outgoing
            : call.type === "MISSED" ? colors.missed
            : colors.rejected;
          const icon: React.ComponentProps<typeof Feather>["name"] =
            call.type === "INCOMING" ? "phone-incoming"
            : call.type === "OUTGOING" ? "phone-outgoing"
            : call.type === "MISSED" ? "phone-missed"
            : "phone-off";
          const label = { INCOMING: "واردة", OUTGOING: "صادرة", MISSED: "فائتة", REJECTED: "مرفوضة" }[call.type] ?? call.type;

          return (
            <View
              key={call.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingVertical: 11,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
                opacity: isIncoming ? 1 : 0.75,
              }}
              testID={`recent-${call.id}`}
            >
              <View style={{
                width: 38, height: 38, borderRadius: 10,
                backgroundColor: color + "18",
                alignItems: "center", justifyContent: "center", marginLeft: 12,
              }}>
                <Feather name={icon} size={17} color={color} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: isIncoming ? "700" : "500", color: colors.foreground }} numberOfLines={1}>
                  {call.caller_name ?? call.phone}
                </Text>
                <Text style={{ fontSize: 11, color: colors.mutedForeground, marginTop: 1 }}>
                  {label} · {formatDuration(call.duration)}
                </Text>
              </View>
              <Text style={{ fontSize: 11, color: colors.mutedForeground }}>{timeAgo(call.timestamp)}</Text>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

function SmallKpi({
  label, value, color, bg, icon, colors,
}: {
  label: string; value: string; color: string; bg: string;
  icon: React.ComponentProps<typeof Feather>["name"];
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={{
      flex: 1,
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
    }}>
      <View style={{ width: 30, height: 30, borderRadius: 8, backgroundColor: bg, alignItems: "center", justifyContent: "center", marginBottom: 6 }}>
        <Feather name={icon} size={15} color={color} />
      </View>
      <Text style={{ fontSize: 18, fontWeight: "700", color: colors.foreground }}>{value}</Text>
      <Text style={{ fontSize: 10, color: colors.mutedForeground, marginTop: 2, textAlign: "center" }}>{label}</Text>
    </View>
  );
}
