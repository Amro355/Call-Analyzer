import { useGetMissedCalls } from "@workspace/api-client-react";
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

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(h / 24);
  if (d > 0) return `منذ ${d} يوم`;
  if (h > 0) return `منذ ${h} ساعة`;
  const m = Math.floor((diff % 3600000) / 60000);
  return `منذ ${m} دقيقة`;
}

export default function MissedScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { data, isLoading, refetch, isFetching } = useGetMissedCalls();

  const s = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scrollContent: {
      padding: 16,
      paddingTop: Platform.OS === "web" ? 67 + 16 : 16,
      paddingBottom: insets.bottom + 100,
    },
    statsRow: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 20,
    },
    statCard: {
      flex: 1,
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      padding: 14,
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border,
    },
    statValue: {
      fontSize: 26,
      fontWeight: "700" as const,
      color: colors.foreground,
      marginTop: 6,
    },
    statLabel: {
      fontSize: 11,
      color: colors.mutedForeground,
      marginTop: 3,
      textAlign: "center",
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: "600" as const,
      color: colors.foreground,
      marginBottom: 10,
    },
    callerRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      padding: 14,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    rank: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.missed + "18",
      alignItems: "center",
      justifyContent: "center",
      marginLeft: 12,
    },
    rankText: {
      fontSize: 12,
      fontWeight: "700" as const,
      color: colors.missed,
    },
    callerName: { fontSize: 14, fontWeight: "600" as const, color: colors.foreground },
    callerMeta: { fontSize: 12, color: colors.mutedForeground, marginTop: 2 },
    countBadge: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 16,
      backgroundColor: colors.missed + "18",
      marginLeft: "auto" as never,
    },
    countText: { fontSize: 14, fontWeight: "700" as const, color: colors.missed },
    emptyContainer: { alignItems: "center", paddingTop: 60 },
    emptyText: { fontSize: 14, color: colors.mutedForeground, marginTop: 8 },
  });

  if (isLoading) {
    return (
      <View style={[s.container, { alignItems: "center", justifyContent: "center" }]}>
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
      <View style={s.statsRow}>
        <View style={s.statCard} testID="stat-today">
          <Feather name="phone-missed" size={22} color={colors.missed} />
          <Text style={s.statValue}>{data?.stats?.today ?? 0}</Text>
          <Text style={s.statLabel}>فائتة اليوم</Text>
        </View>
        <View style={s.statCard} testID="stat-week">
          <Feather name="calendar" size={22} color={colors.mutedForeground} />
          <Text style={s.statValue}>{data?.stats?.week ?? 0}</Text>
          <Text style={s.statLabel}>هذا الأسبوع</Text>
        </View>
      </View>

      <View style={[s.statsRow, { marginBottom: 24 }]}>
        <View style={s.statCard} testID="stat-rate">
          <Feather name="percent" size={22} color={colors.outgoing} />
          <Text style={[s.statValue, { color: colors.outgoing }]}>{data?.stats?.missRate ?? 0}%</Text>
          <Text style={s.statLabel}>معدل الفوات</Text>
        </View>
        <View style={s.statCard} testID="stat-peak">
          <Feather name="clock" size={22} color={colors.primary} />
          <Text style={[s.statValue, { color: colors.primary }]}>{data?.stats?.peakHour ?? 0}:00</Text>
          <Text style={s.statLabel}>ساعة الذروة</Text>
        </View>
      </View>

      <Text style={s.sectionTitle}>أكثر المتصلين الفائتين</Text>

      {(data?.frequentMissed?.length ?? 0) === 0 ? (
        <View style={s.emptyContainer}>
          <Feather name="check-circle" size={40} color={colors.incoming} />
          <Text style={s.emptyText}>لا توجد مكالمات فائتة</Text>
        </View>
      ) : (
        data?.frequentMissed?.slice(0, 15).map((caller, idx) => (
          <View
            key={caller.phone}
            style={s.callerRow}
            testID={`missed-caller-${idx}`}
          >
            <View style={s.rank}>
              <Text style={s.rankText}>{idx + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.callerName} numberOfLines={1}>
                {caller.name ?? "غير معروف"}
              </Text>
              <Text style={s.callerMeta}>
                {caller.phone} · {timeAgo(caller.lastAttempt)}
              </Text>
            </View>
            <View style={s.countBadge}>
              <Text style={s.countText}>{caller.count}×</Text>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}
