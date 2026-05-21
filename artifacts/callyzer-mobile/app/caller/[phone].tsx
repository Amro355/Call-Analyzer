import { Feather } from "@expo/vector-icons";
import { useGetCalls, getGetCallsQueryKey, type Call } from "@workspace/api-client-react";
import { useLocalSearchParams, useRouter } from "expo-router";
import React from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/hooks/useColors";

function formatDuration(seconds: number): string {
  const total = Math.floor(seconds);
  if (total < 60) return `${total}ث`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s > 0 ? `${m}د ${s}ث` : `${m}د`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("ar", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const CALL_TYPE_LABELS: Record<string, string> = {
  INCOMING: "واردة",
  OUTGOING: "صادرة",
  MISSED: "فائتة",
  REJECTED: "مرفوضة",
};

const ANALYSIS_STATUS_LABELS: Record<string, string> = {
  done: "محلَّلة",
  none: "غير محلَّلة",
};

const ANALYSIS_STATUS_COLORS: Record<string, string> = {
  done: "#16a34a",
  none: "#94a3b8",
};

function getCallIcon(type: string): React.ComponentProps<typeof Feather>["name"] {
  switch (type) {
    case "INCOMING": return "phone-incoming";
    case "OUTGOING": return "phone-outgoing";
    case "MISSED": return "phone-missed";
    default: return "phone-off";
  }
}

function getCallColor(colors: ReturnType<typeof useColors>, type: string): string {
  switch (type) {
    case "INCOMING": return colors.incoming;
    case "OUTGOING": return colors.outgoing;
    case "MISSED": return colors.missed;
    default: return colors.rejected;
  }
}

export default function CallerHistoryScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { phone } = useLocalSearchParams<{ phone: string }>();

  const params = { search: phone, limit: 100 };
  const { data, isLoading } = useGetCalls(params, {
    query: { queryKey: getGetCallsQueryKey(params), enabled: !!phone },
  });

  // Filter client-side for exact phone match to avoid fuzzy LIKE returning other numbers
  const calls = (data?.calls ?? []).filter((c) => c.phone === phone);
  const displayName = calls[0]?.caller_name ?? phone;

  const s = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingTop: Platform.OS === "web" ? 67 + 12 : insets.top + 12,
      paddingBottom: 12,
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 10,
    },
    headerInfo: { flex: 1, alignItems: "flex-end" },
    headerName: {
      fontSize: 17,
      fontWeight: "700",
      color: colors.foreground,
      textAlign: "right",
    },
    headerPhone: {
      fontSize: 12,
      color: colors.mutedForeground,
      marginTop: 2,
      textAlign: "right",
    },
    backBtn: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.secondary,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingVertical: 13,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.background,
    },
    iconCircle: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: 12,
    },
    callType: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.foreground,
    },
    callMeta: {
      fontSize: 12,
      color: colors.mutedForeground,
      marginTop: 2,
    },
    analysisChip: {
      fontSize: 10,
      fontWeight: "600",
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 8,
      overflow: "hidden",
      alignSelf: "flex-start",
      marginTop: 4,
    },
    timeText: {
      fontSize: 11,
      color: colors.mutedForeground,
      textAlign: "left",
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    emptyText: {
      fontSize: 14,
      color: colors.mutedForeground,
      textAlign: "center",
    },
    countBadge: {
      fontSize: 11,
      color: colors.mutedForeground,
      paddingHorizontal: 8,
      paddingVertical: 4,
      backgroundColor: colors.secondary,
      borderRadius: 12,
      textAlign: "center",
      alignSelf: "center",
      marginVertical: 10,
    },
  });

  function getAnalysisStatus(call: Call): "done" | "none" {
    return call.analysis_id != null ? "done" : "none";
  }

  function renderCall({ item }: { item: Call }) {
    const typeColor = getCallColor(colors, item.type);
    const icon = getCallIcon(item.type);
    const label = CALL_TYPE_LABELS[item.type] ?? item.type;
    const analysisStatus = getAnalysisStatus(item);
    const isAnalyzed = analysisStatus === "done";

    return (
      <TouchableOpacity
        style={s.row}
        activeOpacity={isAnalyzed ? 0.7 : 1}
        onPress={() => isAnalyzed && item.call_id ? router.push(`/call/${item.call_id}` as never) : undefined}
        disabled={!isAnalyzed || !item.call_id}
      >
        <View style={[s.iconCircle, { backgroundColor: typeColor + "20" }]}>
          <Feather name={icon} size={18} color={typeColor} />
        </View>

        <View style={{ flex: 1 }}>
          <Text style={s.callType}>{label}</Text>
          <Text style={s.callMeta}>{formatDuration(item.duration)}</Text>
          <Text
            style={[
              s.analysisChip,
              {
                color: ANALYSIS_STATUS_COLORS[analysisStatus],
                backgroundColor: ANALYSIS_STATUS_COLORS[analysisStatus] + "20",
              },
            ]}
          >
            {ANALYSIS_STATUS_LABELS[analysisStatus]}
          </Text>
        </View>

        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <Text style={s.timeText}>{formatDateTime(item.timestamp)}</Text>
          {isAnalyzed && (
            <Feather name="chevron-left" size={14} color={colors.mutedForeground} />
          )}
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <View style={s.container}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()} testID="back-btn">
          <Feather name="arrow-right" size={18} color={colors.foreground} />
        </TouchableOpacity>
        <View style={s.headerInfo}>
          <Text style={s.headerName} numberOfLines={1}>
            {displayName}
          </Text>
          {displayName !== phone && (
            <Text style={s.headerPhone}>{phone}</Text>
          )}
        </View>
      </View>

      {/* Body */}
      {isLoading ? (
        <View style={s.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={s.emptyText}>جارٍ تحميل السجل...</Text>
        </View>
      ) : calls.length === 0 ? (
        <View style={s.centered}>
          <Feather name="phone-off" size={40} color={colors.mutedForeground} />
          <Text style={s.emptyText}>لا توجد مكالمات لهذا الرقم</Text>
        </View>
      ) : (
        <FlatList
          data={calls}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderCall}
          ListHeaderComponent={
            <Text style={s.countBadge}>
              {calls.length} مكالمة
            </Text>
          }
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        />
      )}
    </View>
  );
}
