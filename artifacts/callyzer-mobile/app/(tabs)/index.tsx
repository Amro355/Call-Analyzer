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

type PeriodKey = "today" | "yesterday" | "last_week" | "this_month" | "last_month" | "month_before";

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "today",        label: "اليوم"         },
  { key: "yesterday",    label: "أمس"            },
  { key: "last_week",    label: "الأسبوع الماضي" },
  { key: "this_month",   label: "هذا الشهر"      },
  { key: "last_month",   label: "الشهر الماضي"   },
  { key: "month_before", label: "قبل شهرين"      },
];

function getPeriodRange(period: PeriodKey): { date_from: string; date_to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const mo = now.getMonth();
  const d = now.getDate();

  const toISO = (dt: Date) => dt.toISOString();
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const dayEnd   = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);

  switch (period) {
    case "today": {
      const s = new Date(y, mo, d);
      return { date_from: toISO(dayStart(s)), date_to: toISO(dayEnd(s)) };
    }
    case "yesterday": {
      const s = new Date(y, mo, d - 1);
      return { date_from: toISO(dayStart(s)), date_to: toISO(dayEnd(s)) };
    }
    case "last_week": {
      const todayDay = now.getDay();
      const lastSun = new Date(y, mo, d - todayDay - 7);
      const lastSat = new Date(y, mo, d - todayDay - 1);
      return { date_from: toISO(dayStart(lastSun)), date_to: toISO(dayEnd(lastSat)) };
    }
    case "this_month": {
      const s = new Date(y, mo, 1);
      const e = new Date(y, mo + 1, 0);
      return { date_from: toISO(dayStart(s)), date_to: toISO(dayEnd(e)) };
    }
    case "last_month": {
      const s = new Date(y, mo - 1, 1);
      const e = new Date(y, mo, 0);
      return { date_from: toISO(dayStart(s)), date_to: toISO(dayEnd(e)) };
    }
    case "month_before": {
      const s = new Date(y, mo - 2, 1);
      const e = new Date(y, mo - 1, 0);
      return { date_from: toISO(dayStart(s)), date_to: toISO(dayEnd(e)) };
    }
  }
}

export default function HomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { data, isLoading, refetch, isFetching } = useGetDashboard();

  const [period, setPeriod] = useState<PeriodKey>("today");
  const { date_from, date_to } = getPeriodRange(period);

  const newCallersParams = { first_only: true as const, limit: 5, date_from, date_to };
  const { data: newCallersData } = useGetCalls(newCallersParams, {
    query: { queryKey: getGetCallsQueryKey(newCallersParams) },
  });

  const allCallsParams = { limit: 1 as const, date_from, date_to };
  const { data: allCallsData } = useGetCalls(allCallsParams, {
    query: { queryKey: getGetCallsQueryKey(allCallsParams) },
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

  const totalNewCallers = (newCallersData as any)?.total ?? 0;
  const totalAllCalls = (allCallsData as any)?.total ?? 0;
  const newCallersRate = totalAllCalls > 0 ? Math.round((totalNewCallers / totalAllCalls) * 100) : 0;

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
      {/* ─── Hero: المتصلون الجدد ──────────────────────── */}
      <View style={{ marginHorizontal: 16, marginBottom: 16 }}>
        <View
          style={{
            backgroundColor: colors.primary,
            borderRadius: 20,
            padding: 20,
            overflow: "hidden",
          }}
          testID="new-callers-hero"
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

          {/* ── شريط الفترات ── */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingBottom: 14 }}
            style={{ marginHorizontal: -4 }}
          >
            {PERIODS.map((p) => (
              <TouchableOpacity
                key={p.key}
                onPress={() => setPeriod(p.key)}
                testID={`period-${p.key}`}
                style={{
                  flexShrink: 0,
                  paddingHorizontal: 12,
                  paddingVertical: 5,
                  borderRadius: 20,
                  backgroundColor: period === p.key
                    ? "rgba(255,255,255,0.28)"
                    : "rgba(255,255,255,0.10)",
                  borderWidth: period === p.key ? 1 : 0,
                  borderColor: "rgba(255,255,255,0.5)",
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 11,
                    fontWeight: period === p.key ? "700" : "500",
                    color: period === p.key ? "#fff" : "rgba(255,255,255,0.7)",
                  }}
                >
                  {p.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
            <View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <View style={{
                  backgroundColor: "rgba(255,255,255,0.15)",
                  borderRadius: 8, padding: 6,
                }}>
                  <Feather name="user-plus" size={18} color="#fff" />
                </View>
                <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.75)", fontWeight: "500" }}>
                  المتصلون الجدد
                </Text>
              </View>
              <Text style={{ fontSize: 52, fontWeight: "800", color: "#fff", lineHeight: 60 }}>
                {totalNewCallers}
              </Text>
              <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.65)", marginTop: 2 }}>
                {PERIODS.find(p => p.key === period)?.label ?? ""}
              </Text>
            </View>

            <View style={{ alignItems: "flex-end", gap: 10 }}>
              <View style={{
                backgroundColor: "rgba(255,255,255,0.15)",
                borderRadius: 12, padding: 10, minWidth: 72, alignItems: "center",
              }}>
                <Text style={{ fontSize: 20, fontWeight: "700", color: "#fff" }}>{totalNewCallers}</Text>
                <Text style={{ fontSize: 10, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>جديد</Text>
              </View>
              <View style={{
                backgroundColor: "rgba(255,255,255,0.15)",
                borderRadius: 12, padding: 10, minWidth: 72, alignItems: "center",
              }}>
                <Text style={{ fontSize: 20, fontWeight: "700", color: "#fff" }}>{newCallersRate}%</Text>
                <Text style={{ fontSize: 10, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>من الكل</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => router.push(
              `/(tabs)/calls?first_only=true&date_from=${encodeURIComponent(date_from)}&date_to=${encodeURIComponent(date_to)}` as any
            )}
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
            testID="view-new-callers-btn"
          >
            <Text style={{ color: "#fff", fontSize: 13, fontWeight: "600" }}>عرض المتصلين الجدد</Text>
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

      {/* ─── آخر المتصلين الجدد ──────────────────────── */}
      <View style={{ paddingHorizontal: 16, marginBottom: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.foreground }}>
            آخر المتصلين الجدد
          </Text>
          <TouchableOpacity onPress={() => router.push(`/(tabs)/calls?first_only=true&date_from=${encodeURIComponent(date_from)}&date_to=${encodeURIComponent(date_to)}` as any)} testID="see-all-btn">
            <Text style={{ fontSize: 12, color: colors.primary, fontWeight: "500" }}>عرض الكل</Text>
          </TouchableOpacity>
        </View>

        {(newCallersData?.calls?.length ?? 0) === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 30, backgroundColor: colors.card, borderRadius: colors.radius, borderWidth: 1, borderColor: colors.border }}>
            <Feather name="user-plus" size={30} color={colors.mutedForeground} />
            <Text style={{ fontSize: 13, color: colors.mutedForeground, marginTop: 8 }}>لا يوجد متصلون جدد</Text>
          </View>
        ) : (
          newCallersData?.calls?.slice(0, 5).map((call, idx) => (
            <TouchableOpacity
              key={call.id}
              activeOpacity={0.7}
              onPress={() => router.push(`/caller/${encodeURIComponent(call.phone)}` as never)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: colors.card,
                borderRadius: colors.radius,
                padding: 12,
                marginBottom: 8,
                borderWidth: 1.5,
                borderColor: idx === 0 ? colors.primary + "50" : colors.border,
              }}
              testID={`new-caller-${call.id}`}
            >
              <View style={{
                width: 42, height: 42, borderRadius: 12,
                backgroundColor: colors.primary + "18",
                alignItems: "center", justifyContent: "center", marginLeft: 12,
              }}>
                <Feather name="user-plus" size={19} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.foreground }} numberOfLines={1}>
                    {call.caller_name ?? call.phone}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, color: colors.mutedForeground, marginTop: 2 }}>
                  {call.phone} · {formatDuration(call.duration)}
                </Text>
              </View>
              <Text style={{ fontSize: 11, color: colors.mutedForeground }}>{timeAgo(call.timestamp)}</Text>
            </TouchableOpacity>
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
