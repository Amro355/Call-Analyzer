import {
  useGetCalls,
  getGetCallsQueryKey,
  type Call,
} from "@workspace/api-client-react";
import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/hooks/useColors";

const CALL_TYPE_LABELS: Record<string, string> = {
  INCOMING: "واردة",
  OUTGOING: "صادرة",
  MISSED: "فائتة",
  REJECTED: "مرفوضة",
};

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}ث`;
  const m = Math.floor(seconds / 60);
  return `${m}د`;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d}ي`;
  if (h > 0) return `${h}س`;
  const m = Math.floor((diff % 3600000) / 60000);
  return `${m}د`;
}

const TYPE_FILTERS = [
  { label: "الكل", value: "" },
  { label: "واردة", value: "INCOMING" },
  { label: "صادرة", value: "OUTGOING" },
  { label: "فائتة", value: "MISSED" },
  { label: "مرفوضة", value: "REJECTED" },
] as const;

export default function CallsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("INCOMING");
  const [newCallersOnly, setNewCallersOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [dateFrom, setDateFrom] = useState<string | undefined>(undefined);
  const [dateTo, setDateTo] = useState<string | undefined>(undefined);

  // Apply filters when opened via deep link (e.g. from dashboard card)
  const { first_only, date_from, date_to } = useLocalSearchParams<{
    first_only?: string;
    date_from?: string;
    date_to?: string;
  }>();
  useEffect(() => {
    if (first_only === "true") {
      setNewCallersOnly(true);
      setTypeFilter("");
      setPage(1);
    }
    if (date_from) setDateFrom(date_from);
    if (date_to) setDateTo(date_to);
  }, [first_only, date_from, date_to]);

  const params = {
    search: search || undefined,
    type: (!newCallersOnly && typeFilter
      ? typeFilter
      : undefined) as "INCOMING" | "OUTGOING" | "MISSED" | "REJECTED" | undefined,
    first_only: newCallersOnly || undefined,
    date_from: dateFrom,
    date_to: dateTo,
    page,
    limit: 30,
  };

  const { data, isLoading, isFetching } = useGetCalls(params, {
    query: { queryKey: getGetCallsQueryKey(params) },
  });

  function getCallColor(type: string) {
    switch (type) {
      case "INCOMING": return colors.incoming;
      case "OUTGOING": return colors.outgoing;
      case "MISSED": return colors.missed;
      default: return colors.rejected;
    }
  }

  function getCallIcon(type: string): React.ComponentProps<typeof Feather>["name"] {
    switch (type) {
      case "INCOMING": return "phone-incoming";
      case "OUTGOING": return "phone-outgoing";
      case "MISSED": return "phone-missed";
      default: return "phone-off";
    }
  }

  const s = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    searchRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.card,
      borderRadius: colors.radius,
      marginHorizontal: 16,
      marginTop: Platform.OS === "web" ? 67 + 12 : 12,
      marginBottom: 8,
      paddingHorizontal: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    searchInput: {
      flex: 1,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.foreground,
      textAlign: "right",
    },
    filterRow: {
      flexDirection: "row",
      paddingHorizontal: 16,
      gap: 8,
      marginBottom: 12,
      flexWrap: "wrap",
    },
    filterChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 20,
      borderWidth: 1,
    },
    filterChipText: {
      fontSize: 12,
      fontWeight: "500" as const,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    iconCircle: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: 12,
    },
    name: { fontSize: 14, fontWeight: "600" as const, color: colors.foreground },
    meta: { fontSize: 12, color: colors.mutedForeground, marginTop: 2 },
    time: { fontSize: 11, color: colors.mutedForeground, marginLeft: "auto" as never },
    newBadge: {
      fontSize: 9,
      fontWeight: "600" as const,
      color: colors.primaryForeground,
      backgroundColor: colors.primary,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 8,
      overflow: "hidden" as const,
    },
    loadMore: {
      padding: 16,
      alignItems: "center",
    },
    loadMoreText: { fontSize: 13, color: colors.primary, fontWeight: "500" as const },
    emptyContainer: { alignItems: "center", paddingTop: 60 },
    emptyText: { fontSize: 14, color: colors.mutedForeground, marginTop: 8 },
  });

  const renderItem = ({ item }: { item: Call }) => (
    <TouchableOpacity
      style={s.row}
      testID={`call-row-${item.id}`}
      activeOpacity={0.7}
      onPress={() => router.push(`/call/${item.call_id ?? item.id}`)}
    >
      <View style={[s.iconCircle, { backgroundColor: getCallColor(item.type) + "18" }]}>
        <Feather name={getCallIcon(item.type)} size={18} color={getCallColor(item.type)} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Text style={s.name} numberOfLines={1}>
            {item.caller_name ?? item.phone}
          </Text>
          {item.is_first_call === 1 && <Text style={s.newBadge}>جديد</Text>}
        </View>
        <Text style={s.meta}>
          {CALL_TYPE_LABELS[item.type]} · {formatDuration(item.duration)} · {item.phone}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        <Text style={s.time}>{timeAgo(item.timestamp)}</Text>
        <Feather name="chevron-left" size={14} color={colors.mutedForeground} />
      </View>
    </TouchableOpacity>
  );

  const totalPages = data ? Math.ceil(data.total / 30) : 1;

  return (
    <View style={s.container}>
      <View style={s.searchRow}>
        <Feather name="search" size={16} color={colors.mutedForeground} />
        <TextInput
          style={s.searchInput}
          value={search}
          onChangeText={(t) => { setSearch(t); setPage(1); }}
          placeholder="بحث بالاسم أو الرقم..."
          placeholderTextColor={colors.mutedForeground}
          testID="search-input"
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => setSearch("")}>
            <Feather name="x" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>
        )}
      </View>

      <View style={s.filterRow}>
        {/* Active date range chip */}
        {(dateFrom || dateTo) && (
          <TouchableOpacity
            onPress={() => { setDateFrom(undefined); setDateTo(undefined); setPage(1); }}
            style={[s.filterChip, { backgroundColor: colors.primary + "18", borderColor: colors.primary, flexDirection: "row", alignItems: "center", gap: 4 }]}
            testID="filter-date-range"
          >
            <Feather name="calendar" size={11} color={colors.primary} />
            <Text style={[s.filterChipText, { color: colors.primary }]}>
              {dateFrom ? dateFrom.slice(0, 10) : ""}
              {dateFrom && dateTo ? " → " : ""}
              {dateTo ? dateTo.slice(0, 10) : ""}
            </Text>
            <Feather name="x" size={11} color={colors.primary} />
          </TouchableOpacity>
        )}

        {/* New callers filter */}
        <TouchableOpacity
          key="new"
          onPress={() => {
            setNewCallersOnly((v) => {
              if (!v) setTypeFilter("");
              return !v;
            });
            setPage(1);
          }}
          style={[
            s.filterChip,
            {
              backgroundColor: newCallersOnly ? colors.primary : colors.card,
              borderColor: newCallersOnly ? colors.primary : colors.border,
            },
          ]}
          testID="filter-new"
        >
          <Text
            style={[
              s.filterChipText,
              { color: newCallersOnly ? colors.primaryForeground : colors.foreground },
            ]}
          >
            ✦ جديد
          </Text>
        </TouchableOpacity>

        {/* Type filters — hidden when new callers filter is active */}
        {!newCallersOnly && TYPE_FILTERS.map((f) => (
          <TouchableOpacity
            key={f.value}
            onPress={() => { setTypeFilter(f.value); setPage(1); }}
            style={[
              s.filterChip,
              {
                backgroundColor: typeFilter === f.value ? colors.primary : colors.card,
                borderColor: typeFilter === f.value ? colors.primary : colors.border,
              },
            ]}
            testID={`filter-${f.value || "all"}`}
          >
            <Text
              style={[
                s.filterChipText,
                { color: typeFilter === f.value ? colors.primaryForeground : colors.foreground },
              ]}
            >
              {f.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {isLoading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={data?.calls ?? []}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderItem}
          scrollEnabled={!!(data?.calls && data.calls.length > 0)}
          ListEmptyComponent={
            <View style={s.emptyContainer}>
              <Feather name="phone-off" size={40} color={colors.mutedForeground} />
              <Text style={s.emptyText}>لا توجد مكالمات</Text>
            </View>
          }
          ListFooterComponent={
            totalPages > page ? (
              <TouchableOpacity
                style={s.loadMore}
                onPress={() => setPage((p) => p + 1)}
                testID="load-more"
              >
                {isFetching ? (
                  <ActivityIndicator color={colors.primary} size="small" />
                ) : (
                  <Text style={s.loadMoreText}>تحميل المزيد</Text>
                )}
              </TouchableOpacity>
            ) : null
          }
          contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
        />
      )}
    </View>
  );
}
