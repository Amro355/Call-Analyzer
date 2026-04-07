import { useGetDashboard } from "@workspace/api-client-react";
import { Feather } from "@expo/vector-icons";
import React from "react";
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/hooks/useColors";

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}ث`;
  const m = Math.floor(seconds / 60);
  return `${m}د`;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (h > 24) return `${Math.floor(h / 24)}ي`;
  if (h > 0) return `${h}س`;
  return `${m}د`;
}

const CALL_TYPE_LABELS: Record<string, string> = {
  INCOMING: "واردة",
  OUTGOING: "صادرة",
  MISSED: "فائتة",
  REJECTED: "مرفوضة",
};

export default function HomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { data, isLoading, refetch, isFetching } = useGetDashboard();

  const s = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    scrollContent: {
      padding: 16,
      paddingTop: Platform.OS === "web" ? 67 + 16 : 16,
      paddingBottom: insets.bottom + 100,
    },
    greeting: {
      fontSize: 22,
      fontWeight: "700" as const,
      color: colors.foreground,
      marginBottom: 4,
    },
    subtitle: {
      fontSize: 13,
      color: colors.mutedForeground,
      marginBottom: 20,
    },
    kpiGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
      marginBottom: 20,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: "600" as const,
      color: colors.foreground,
      marginBottom: 10,
    },
    callRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      padding: 12,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    callIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: 12,
    },
    callName: {
      fontSize: 14,
      fontWeight: "600" as const,
      color: colors.foreground,
    },
    callMeta: {
      fontSize: 12,
      color: colors.mutedForeground,
      marginTop: 2,
    },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 20,
      fontSize: 11,
      fontWeight: "500" as const,
    },
    timeText: {
      fontSize: 11,
      color: colors.mutedForeground,
      marginLeft: "auto" as never,
    },
    newBadge: {
      fontSize: 10,
      fontWeight: "600" as const,
      color: colors.primaryForeground,
      backgroundColor: colors.primary,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 10,
      overflow: "hidden" as const,
    },
    loadingContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingTop: 80,
    },
  });

  function getCallColor(type: string) {
    switch (type) {
      case "INCOMING": return colors.incoming;
      case "OUTGOING": return colors.outgoing;
      case "MISSED": return colors.missed;
      default: return colors.rejected;
    }
  }

  function getCallIcon(type: string) {
    switch (type) {
      case "INCOMING": return "phone-incoming" as const;
      case "OUTGOING": return "phone-outgoing" as const;
      case "MISSED": return "phone-missed" as const;
      default: return "phone-off" as const;
    }
  }

  if (isLoading) {
    return (
      <View style={[s.container, s.loadingContainer]}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  return (
    <ScrollView
      style={s.container}
      contentContainerStyle={s.scrollContent}
      refreshControl={
        <RefreshControl
          refreshing={isFetching && !isLoading}
          onRefresh={refetch}
          tintColor={colors.primary}
        />
      }
    >
      <Text style={s.greeting}>لوحة التحكم</Text>
      <Text style={s.subtitle}>ملخص نشاط المكالمات</Text>

      <View style={s.kpiGrid}>
        <KpiCard
          title="المكالمات اليوم"
          value={String(data?.totalCallsToday ?? 0)}
          icon="phone"
          iconBg={colors.primary + "20"}
          iconColor={colors.primary}
          colors={colors}
        />
        <KpiCard
          title="الفائتة اليوم"
          value={String(data?.missedCallsToday ?? 0)}
          icon="phone-missed"
          iconBg={colors.missed + "20"}
          iconColor={colors.missed}
          colors={colors}
        />
        <KpiCard
          title="متصلون جدد"
          value={String(data?.newCallersToday ?? 0)}
          icon="user-plus"
          iconBg={colors.outgoing + "20"}
          iconColor={colors.outgoing}
          colors={colors}
        />
        <KpiCard
          title="متوسط المدة"
          value={formatDuration(data?.avgDuration ?? 0)}
          icon="clock"
          iconBg={colors.incoming + "20"}
          iconColor={colors.incoming}
          colors={colors}
        />
      </View>

      <Text style={s.sectionTitle}>آخر المكالمات</Text>
      {data?.recentCalls?.slice(0, 8).map((call) => (
        <View
          key={call.id}
          style={[s.callRow, call.is_first_call === 1 && { borderColor: colors.primary + "40" }]}
          testID={`call-${call.id}`}
        >
          <View style={[s.callIcon, { backgroundColor: getCallColor(call.type) + "18" }]}>
            <Feather name={getCallIcon(call.type)} size={18} color={getCallColor(call.type)} />
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={s.callName} numberOfLines={1}>
                {call.caller_name ?? call.phone}
              </Text>
              {call.is_first_call === 1 && <Text style={s.newBadge}>جديد</Text>}
            </View>
            <Text style={s.callMeta}>
              {CALL_TYPE_LABELS[call.type] ?? call.type} · {formatDuration(call.duration)}
            </Text>
          </View>
          <Text style={s.timeText}>{timeAgo(call.timestamp)}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

function KpiCard({
  title,
  value,
  icon,
  iconBg,
  iconColor,
  colors,
}: {
  title: string;
  value: string;
  icon: React.ComponentProps<typeof Feather>["name"];
  iconBg: string;
  iconColor: string;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View
      style={{
        flex: 1,
        minWidth: "45%",
        backgroundColor: colors.card,
        borderRadius: colors.radius,
        padding: 14,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <View style={{ width: 34, height: 34, borderRadius: 8, backgroundColor: iconBg, alignItems: "center", justifyContent: "center", marginBottom: 8 }}>
        <Feather name={icon} size={17} color={iconColor} />
      </View>
      <Text style={{ fontSize: 11, color: colors.mutedForeground, marginBottom: 6 }}>{title}</Text>
      <Text style={{ fontSize: 28, fontWeight: "700", color: colors.foreground }}>{value}</Text>
    </View>
  );
}
