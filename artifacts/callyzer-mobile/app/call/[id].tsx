import { Feather } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { customFetch } from "@workspace/api-client-react";

import { useColors } from "@/hooks/useColors";

type Analysis = {
  id: number;
  phone: string | null;
  call_id: string | null;
  filename: string | null;
  transcription: string | null;
  summary: string | null;
  sentiment: string | null;
  topics: string[];
  action_items: string[];
  language: string | null;
  customer_evaluation: string | null;
  created_at: string;
};

const SENTIMENT_ICON: Record<string, React.ComponentProps<typeof Feather>["name"]> = {
  إيجابي: "smile",
  سلبي: "frown",
  محايد: "meh",
};

const SENTIMENT_COLOR: Record<string, string> = {
  إيجابي: "#16a34a",
  سلبي: "#ef4444",
  محايد: "#f59e0b",
};

const EVAL_LABEL: Record<string, string> = {
  مهتم: "مهتم",
  غير_مهتم: "غير مهتم",
  يحتاج_متابعة: "يحتاج متابعة",
};

const EVAL_COLOR: Record<string, string> = {
  مهتم: "#16a34a",
  غير_مهتم: "#ef4444",
  يحتاج_متابعة: "#f59e0b",
};

function Section({
  title,
  icon,
  children,
  colors,
}: {
  title: string;
  icon: React.ComponentProps<typeof Feather>["name"];
  children: React.ReactNode;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: colors.radius,
        borderWidth: 1,
        borderColor: colors.border,
        padding: 16,
        marginBottom: 12,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 10, gap: 6 }}>
        <Feather name={icon} size={15} color={colors.primary} />
        <Text style={{ fontSize: 13, fontWeight: "600", color: colors.primary }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

const MAX_POLLING_ATTEMPTS = 6;
const POLLING_INTERVAL_MS = 5000;

export default function CallDetailScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const retryCountRef = useRef(0);
  const [isPolling, setIsPolling] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery<Analysis>({
    queryKey: ["analysis-by-call", id],
    queryFn: () => customFetch<Analysis>(`/api/analysis/by-call/${id}`),
    enabled: !!id,
    retry: false,
  });

  const is404 = isError && (error as { status?: number })?.status === 404;

  useEffect(() => {
    retryCountRef.current = 0;
    setIsPolling(false);
  }, [id]);

  useEffect(() => {
    if (!is404 || retryCountRef.current >= MAX_POLLING_ATTEMPTS) {
      setIsPolling(false);
      return;
    }
    setIsPolling(true);
    const timer = setTimeout(() => {
      retryCountRef.current += 1;
      refetch();
    }, POLLING_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [is404, error, refetch]);

  const showProcessing = is404 && isPolling;

  const s = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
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
    headerTitle: {
      fontSize: 17,
      fontWeight: "600",
      color: colors.foreground,
      flex: 1,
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
    bodyText: {
      fontSize: 14,
      color: colors.foreground,
      lineHeight: 22,
      textAlign: "right",
    },
    mutedText: {
      fontSize: 13,
      color: colors.mutedForeground,
      textAlign: "right",
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 20,
      alignSelf: "flex-start",
    },
    chipText: {
      fontSize: 13,
      fontWeight: "600",
    },
    bullet: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      marginBottom: 8,
    },
    bulletDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      marginTop: 7,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
    },
    errorText: {
      fontSize: 14,
      color: colors.mutedForeground,
      textAlign: "center",
      paddingHorizontal: 32,
    },
  });

  return (
    <View style={s.container}>
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()} testID="back-btn">
          <Feather name="arrow-right" size={18} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>تفاصيل التحليل</Text>
      </View>

      {isLoading || showProcessing ? (
        <View style={s.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={s.mutedText}>
            {showProcessing ? "التحليل قيد المعالجة..." : "جارٍ تحميل التحليل..."}
          </Text>
        </View>
      ) : isError ? (
        <View style={s.centered}>
          <Feather name="alert-circle" size={40} color={colors.mutedForeground} />
          <Text style={s.errorText}>
            {is404
              ? "لا يوجد تحليل لهذه المكالمة بعد.\nيمكنك رفع الملف الصوتي من شاشة الإعداد."
              : "تعذّر تحميل التحليل. تحقق من الاتصال وحاول مجدداً."}
          </Text>
        </View>
      ) : data ? (
        <ScrollView
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + 100,
          }}
        >
          {/* Sentiment + Customer evaluation row */}
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
            {data.sentiment && (
              <View
                style={[
                  s.chip,
                  { backgroundColor: (SENTIMENT_COLOR[data.sentiment] ?? colors.muted) + "22" },
                ]}
              >
                <Feather
                  name={SENTIMENT_ICON[data.sentiment] ?? "meh"}
                  size={14}
                  color={SENTIMENT_COLOR[data.sentiment] ?? colors.mutedForeground}
                />
                <Text
                  style={[
                    s.chipText,
                    { color: SENTIMENT_COLOR[data.sentiment] ?? colors.mutedForeground },
                  ]}
                >
                  {data.sentiment}
                </Text>
              </View>
            )}
            {data.customer_evaluation && (
              <View
                style={[
                  s.chip,
                  {
                    backgroundColor:
                      (EVAL_COLOR[data.customer_evaluation] ?? colors.muted) + "22",
                  },
                ]}
              >
                <Feather
                  name="user"
                  size={14}
                  color={EVAL_COLOR[data.customer_evaluation] ?? colors.mutedForeground}
                />
                <Text
                  style={[
                    s.chipText,
                    { color: EVAL_COLOR[data.customer_evaluation] ?? colors.mutedForeground },
                  ]}
                >
                  {EVAL_LABEL[data.customer_evaluation] ?? data.customer_evaluation}
                </Text>
              </View>
            )}
          </View>

          {/* Summary */}
          {data.summary ? (
            <Section title="ملخص المكالمة" icon="file-text" colors={colors}>
              <Text style={s.bodyText}>{data.summary}</Text>
            </Section>
          ) : null}

          {/* Action Items */}
          {data.action_items && data.action_items.length > 0 ? (
            <Section title="بنود الإجراء" icon="check-square" colors={colors}>
              {data.action_items.map((item, i) => (
                <View key={i} style={s.bullet}>
                  <View style={[s.bulletDot, { backgroundColor: colors.primary }]} />
                  <Text style={[s.bodyText, { flex: 1 }]}>{item}</Text>
                </View>
              ))}
            </Section>
          ) : null}

          {/* Topics */}
          {data.topics && data.topics.length > 0 ? (
            <Section title="المواضيع" icon="tag" colors={colors}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {data.topics.map((topic, i) => (
                  <View
                    key={i}
                    style={{
                      backgroundColor: colors.accent,
                      borderRadius: 16,
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: colors.accentForeground }}>{topic}</Text>
                  </View>
                ))}
              </View>
            </Section>
          ) : null}

          {/* Transcription */}
          {data.transcription ? (
            <Section title="النص المفرَّغ" icon="mic" colors={colors}>
              <Text style={[s.bodyText, { color: colors.mutedForeground, fontSize: 13 }]}>
                {data.transcription}
              </Text>
            </Section>
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );
}
