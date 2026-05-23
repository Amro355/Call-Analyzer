import { Feather } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useGetDevices } from "@workspace/api-client-react";
import React, { useEffect, useRef, useState } from "react";
import * as DocumentPicker from "expo-document-picker";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";

import { useColors } from "@/hooks/useColors";
import { syncCallLog, LAST_SYNC_TS_KEY, SERVER_URL_KEY, NEW_CALLERS_ONLY_KEY } from "../../lib/callSync";
import { syncDeviceContacts, LAST_CONTACT_SYNC_KEY } from "../../lib/contactSync";
import {
  registerBackgroundSync,
  unregisterBackgroundSync,
  isBackgroundSyncRegistered,
  getLastBackgroundSyncTime,
  BG_SYNC_INTERVAL_KEY,
  BG_SYNC_ENABLED_KEY,
} from "../../lib/backgroundSync";
import {
  pickRecordingsFolder,
  getStoredRecordingsFolder,
  clearStoredRecordingsFolder,
  scanAndUploadNewRecordings,
  isAutoscanEnabled,
  setAutoscanEnabled,
  getLastUploadTime,
  getFailedUploadCount,
  resetFailedUploadCount,
  type ScanResult,
  type ScanProgressCallback,
} from "../../lib/recordingsWatcher";
import {
  startCallEndMonitoring,
  stopCallEndMonitoring,
  isCallEndMonitoringActive,
  CALL_MONITOR_ENABLED_KEY,
  NEW_CALLER_NOTIFICATIONS_KEY,
} from "../../lib/callEndDetector";

const INTERVALS = [
  { label: "كل 15 دقيقة", value: 15 },
  { label: "كل 30 دقيقة", value: 30 },
  { label: "كل ساعة", value: 60 },
  { label: "كل ساعتين", value: 120 },
];

export default function SettingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { data: devicesList, refetch: refetchDevices } = useGetDevices();

  const [bgEnabled, setBgEnabled] = useState(false);
  const [syncInterval, setSyncInterval] = useState(15);
  const [manualSyncing, setManualSyncing] = useState(false);
  const [fullSyncing, setFullSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");
  const [lastManualSync, setLastManualSync] = useState<string | null>(null);
  const [lastBgSync, setLastBgSync] = useState<string | null>(null);
  const [contactsSyncing, setContactsSyncing] = useState(false);
  const [contactsSyncMsg, setContactsSyncMsg] = useState("");
  const [recordingUploading, setRecordingUploading] = useState(false);
  const [recordingMsg, setRecordingMsg] = useState("");
  const [recordingResult, setRecordingResult] = useState<{
    summary?: string; sentiment?: string; topics?: string[]; action_items?: string[]; customer_evaluation?: string | null;
  } | null>(null);
  const [folderUri, setFolderUri] = useState<string | null>(null);
  const [autoscan, setAutoscan] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState("");
  const [scanProgress, setScanProgress] = useState<{ current: number; total: number; filename: string } | null>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const progressFlashAnim = useRef(new Animated.Value(0)).current;
  const progressOpacityAnim = useRef(new Animated.Value(1)).current;
  const [progressDisplayData, setProgressDisplayData] = useState<{ current: number; total: number; filename: string } | null>(null);

  useEffect(() => {
    if (scanProgress !== null) {
      setProgressDisplayData(scanProgress);
      progressOpacityAnim.setValue(1);
      progressFlashAnim.setValue(0);
      const pct = (scanProgress.current / scanProgress.total) * 100;
      Animated.timing(progressAnim, {
        toValue: pct,
        duration: 300,
        useNativeDriver: false,
      }).start();
    }
  }, [scanProgress]);

  useEffect(() => {
    if (!scanning && progressDisplayData !== null) {
      progressFlashAnim.setValue(0);
      Animated.sequence([
        Animated.timing(progressFlashAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: false,
        }),
        Animated.timing(progressFlashAnim, {
          toValue: 0.6,
          duration: 200,
          useNativeDriver: false,
        }),
        Animated.timing(progressFlashAnim, {
          toValue: 1,
          duration: 200,
          useNativeDriver: false,
        }),
        Animated.timing(progressOpacityAnim, {
          toValue: 0,
          duration: 500,
          useNativeDriver: false,
        }),
      ]).start(() => {
        setProgressDisplayData(null);
        progressFlashAnim.setValue(0);
        progressOpacityAnim.setValue(1);
        progressAnim.setValue(0);
      });
    }
  }, [scanning]);

  const [lastScanResult, setLastScanResult] = useState<ScanResult | null>(null);
  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [lastUploadTime, setLastUploadTime] = useState<string | null>(null);
  const [failedUploads, setFailedUploads] = useState(0);
  const [newCallersOnly, setNewCallersOnly] = useState(true);
  const [newCallerNotifications, setNewCallerNotifications] = useState(true);
  const [lastContactSync, setLastContactSync] = useState<string | null>(null);
  const [newCallersLast24h, setNewCallersLast24h] = useState<number | null>(null);

  useEffect(() => {
    async function loadState() {
      const [enabled, interval, lastSync, lastBg] = await Promise.all([
        AsyncStorage.getItem(BG_SYNC_ENABLED_KEY),
        AsyncStorage.getItem(BG_SYNC_INTERVAL_KEY),
        AsyncStorage.getItem(LAST_SYNC_TS_KEY),
        getLastBackgroundSyncTime(),
      ]);
      if (enabled === "true") setBgEnabled(true);
      if (interval) setSyncInterval(parseInt(interval));
      if (lastSync) setLastManualSync(new Date(parseInt(lastSync)).toLocaleTimeString("ar"));
      if (lastBg) setLastBgSync(new Date(lastBg).toLocaleTimeString("ar"));
      const registered = await isBackgroundSyncRegistered();
      setBgEnabled(registered);
      const [storedFolder, autoOn] = await Promise.all([
        getStoredRecordingsFolder(),
        isAutoscanEnabled(),
      ]);
      setFolderUri(storedFolder);
      setAutoscan(autoOn);

      // Load call monitoring telemetry
      const monitorOn = await AsyncStorage.getItem(CALL_MONITOR_ENABLED_KEY);
      setMonitorEnabled(monitorOn === "true" || isCallEndMonitoringActive());
      const [lastUpTs, failedCount, newCallersOnlyVal, lastContactSyncTs, newCallerNotifVal] = await Promise.all([
        getLastUploadTime(),
        getFailedUploadCount(),
        AsyncStorage.getItem(NEW_CALLERS_ONLY_KEY),
        AsyncStorage.getItem(LAST_CONTACT_SYNC_KEY),
        AsyncStorage.getItem(NEW_CALLER_NOTIFICATIONS_KEY),
      ]);
      if (lastUpTs) setLastUploadTime(new Date(lastUpTs).toLocaleString("ar"));
      setFailedUploads(failedCount);
      setNewCallersOnly(newCallersOnlyVal === null ? true : newCallersOnlyVal === "true");
      setNewCallerNotifications(newCallerNotifVal === null ? true : newCallerNotifVal === "true");
      if (lastContactSyncTs) setLastContactSync(new Date(parseInt(lastContactSyncTs)).toLocaleString("ar"));

      // Fetch new callers last 24h counter from server
      const storedUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
      if (storedUrl) {
        try {
          const axios = (await import("axios")).default;
          const dashRes = await axios.get(`${storedUrl.replace(/\/$/, "")}/api/dashboard`, { timeout: 5000 });
          setNewCallersLast24h((dashRes.data as { newCallersLast24h?: number }).newCallersLast24h ?? null);
        } catch {
          // ignore — counter stays null (hidden)
        }
      }
    }
    loadState();
  }, []);

  async function toggleNewCallersOnly(value: boolean) {
    await AsyncStorage.setItem(NEW_CALLERS_ONLY_KEY, value ? "true" : "false");
    setNewCallersOnly(value);
    showMsg(value ? "✓ وضع المتصلين الجدد فقط مفعّل" : "وضع كل المكالمات مفعّل");
  }

  async function toggleNewCallerNotifications(value: boolean) {
    await AsyncStorage.setItem(NEW_CALLER_NOTIFICATIONS_KEY, value ? "true" : "false");
    setNewCallerNotifications(value);
    showMsg(value ? "✓ تم تفعيل إشعارات المتصلين الجدد" : "تم إيقاف إشعارات المتصلين الجدد");
  }

  async function toggleMonitoring(value: boolean) {
    await AsyncStorage.setItem(CALL_MONITOR_ENABLED_KEY, value ? "true" : "false");
    if (value) {
      startCallEndMonitoring();
      setMonitorEnabled(true);
      showMsg("✓ تم تفعيل مراقبة نهاية المكالمة — جارٍ مزامنة جهات الاتصال...");
      // Sync contacts non-blocking so the contacts table is populated before first call decision
      syncDeviceContacts().then((result) => {
        if (result.error) {
          showMsg(`⚠ مراقبة مفعّلة — فشل تحديث جهات الاتصال: ${result.error}`);
        } else {
          const ts = new Date().toLocaleString("ar");
          setLastContactSync(ts);
          showMsg(`✓ مراقبة مفعّلة — ${result.total} جهة اتصال محدّثة`);
        }
      }).catch(() => {
        showMsg("✓ تم تفعيل مراقبة نهاية المكالمة");
      });
    } else {
      stopCallEndMonitoring();
      setMonitorEnabled(false);
      showMsg("تم إيقاف مراقبة نهاية المكالمة");
    }
  }

  async function handleResetFailedUploads() {
    await resetFailedUploadCount();
    setFailedUploads(0);
    showMsg("تم إعادة تعيين عداد الأخطاء");
  }

  async function handlePickFolder() {
    try {
      const uri = await pickRecordingsFolder();
      if (uri) {
        setFolderUri(uri);
        setScanMsg("✓ تم اختيار المجلد — جارٍ الفحص الأول...");
        // Enable autoscan + background sync automatically so uploads continue
        // even when the app is backgrounded or the phone is idle.
        await setAutoscanEnabled(true);
        setAutoscan(true);
        if (!bgEnabled) {
          try {
            await registerBackgroundSync(syncInterval);
            setBgEnabled(true);
          } catch {
            // non-fatal — foreground uploads still work
          }
        }
        // Kick off immediate scan so the user sees uploads right away
        try {
          const result = await scanAndUploadNewRecordings();
          setLastScanResult(result);
          setScanMsg(`✓ تم رفع ${result.uploaded} من أصل ${result.scanned} ملف — الرفع التلقائي في الخلفية مفعّل`);
        } catch (e: unknown) {
          setScanMsg(`✓ تم اختيار المجلد — لكن الفحص الأول فشل: ${String(e)}`);
        }
      } else {
        setScanMsg("لم يتم اختيار مجلد");
      }
    } catch (e: unknown) {
      Alert.alert("خطأ", String(e));
    }
  }

  async function handleClearFolder() {
    await clearStoredRecordingsFolder();
    setFolderUri(null);
    setLastScanResult(null);
    setScanMsg("تم مسح المجلد");
  }

  async function handleScanNow() {
    setScanning(true);
    setScanMsg("");
    setScanProgress(null);
    setLastScanResult(null);

    const onProgress: ScanProgressCallback = (current, total, filename) => {
      setScanProgress({ current, total, filename });
    };

    try {
      const result = await scanAndUploadNewRecordings(onProgress);
      setLastScanResult(result);
      setScanProgress(null);

      const failedAnalysis = result.errors.filter((e) => e.includes("فشل التحليل")).length;
      const failedUpload = result.failed - failedAnalysis;
      const parts: string[] = [];
      if (result.uploaded > 0) parts.push(`✓ تم تحليل ${result.uploaded}`);
      if (failedUpload > 0) parts.push(`فشل رفع ${failedUpload}`);
      if (failedAnalysis > 0) parts.push(`فشل تحليل ${failedAnalysis}`);

      if (parts.length === 0 && result.errors.length > 0) {
        setScanMsg(`تنبيه: ${result.errors[0]}`);
      } else if (parts.length === 0) {
        setScanMsg("✓ لا توجد ملفات جديدة للرفع");
      } else {
        setScanMsg(parts.join(" · "));
        if (Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }
    } catch (e: unknown) {
      setScanProgress(null);
      setScanMsg(`فشل: ${String(e)}`);
    } finally {
      setScanning(false);
    }
  }

  async function handleToggleAutoscan(value: boolean) {
    await setAutoscanEnabled(value);
    setAutoscan(value);
    setScanMsg(value ? "✓ تم تفعيل الفحص التلقائي" : "تم إيقاف الفحص التلقائي");
  }

  function shortenFolderUri(uri: string): string {
    try {
      const decoded = decodeURIComponent(uri);
      const tree = decoded.split("/tree/").pop() ?? decoded;
      const parts = tree.split(":");
      const path = parts[parts.length - 1] ?? tree;
      return path || decoded.slice(-40);
    } catch {
      return uri.slice(-40);
    }
  }

  async function toggleBackgroundSync(value: boolean) {
    try {
      if (value) {
        await registerBackgroundSync(syncInterval);
        setBgEnabled(true);
        showMsg("تم تفعيل المزامنة التلقائية");
      } else {
        await unregisterBackgroundSync();
        setBgEnabled(false);
        showMsg("تم إيقاف المزامنة التلقائية");
      }
    } catch (e: unknown) {
      Alert.alert("خطأ", String(e));
    }
  }

  async function changeInterval(minutes: number) {
    setSyncInterval(minutes);
    if (bgEnabled) {
      await registerBackgroundSync(minutes);
      showMsg(`تم تحديث الفترة إلى كل ${minutes} دقيقة`);
    }
  }

  function showMsg(msg: string) {
    setSyncMsg(msg);
    setTimeout(() => setSyncMsg(""), 3000);
  }

  async function runManualSync() {
    setManualSyncing(true);
    setSyncMsg("");
    try {
      const result = await syncCallLog();
      if (result.error) {
        setSyncMsg(`تنبيه: ${result.error}`);
      } else {
        const msg = `تمت المزامنة: ${result.synced} مكالمة, ${result.firstCallers} متصل جديد`;
        setSyncMsg(msg);
        setLastManualSync(new Date().toLocaleTimeString("ar"));
        if (Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
        refetchDevices();
      }
    } catch (e: unknown) {
      setSyncMsg(`فشل: ${String(e)}`);
    } finally {
      setManualSyncing(false);
    }
  }

  async function runFullSync() {
    Alert.alert(
      "مزامنة السجل الكامل",
      "سيتم جلب كامل سجل المكالمات من الذاكرة (حتى 5000 مكالمة). قد تستغرق المزامنة وقتاً أطول من المعتاد.",
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "تأكيد",
          onPress: async () => {
            setFullSyncing(true);
            setSyncMsg("");
            try {
              // Clear last sync timestamp so syncCallLog starts from timestamp 0
              await AsyncStorage.removeItem(LAST_SYNC_TS_KEY);
              const result = await syncCallLog(0);
              if (result.error) {
                setSyncMsg(`تنبيه: ${result.error}`);
              } else {
                setSyncMsg(`✓ مزامنة كاملة: ${result.synced} مكالمة, ${result.firstCallers} متصل جديد`);
                setLastManualSync(new Date().toLocaleTimeString("ar"));
                if (Platform.OS !== "web") {
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                }
                refetchDevices();
              }
            } catch (e: unknown) {
              setSyncMsg(`فشل: ${String(e)}`);
            } finally {
              setFullSyncing(false);
            }
          },
        },
      ],
    );
  }

  async function runContactsSync() {
    setContactsSyncing(true);
    setContactsSyncMsg("");
    try {
      const result = await syncDeviceContacts();
      if (result.error) {
        setContactsSyncMsg(`تنبيه: ${result.error}`);
      } else {
        setContactsSyncMsg(`تمت المزامنة: ${result.imported} جهة اتصال من أصل ${result.total}`);
        if (Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }
    } catch (e: unknown) {
      setContactsSyncMsg(`فشل: ${String(e)}`);
    } finally {
      setContactsSyncing(false);
      setTimeout(() => setContactsSyncMsg(""), 5000);
    }
  }

  async function uploadRecordingForAnalysis() {
    setRecordingUploading(true);
    setRecordingMsg("");
    setRecordingResult(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["audio/*", "video/mp4", "application/octet-stream"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled) {
        setRecordingUploading(false);
        return;
      }
      const asset = picked.assets[0];
      if (!asset) {
        setRecordingMsg("لم يتم اختيار ملف");
        setRecordingUploading(false);
        return;
      }

      setRecordingMsg("جارٍ التفريغ والتحليل...");

      const serverUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
      if (!serverUrl) {
        setRecordingMsg("الرجاء تحديد رابط الخادم أولاً");
        setRecordingUploading(false);
        return;
      }

      const formData = new FormData();
      formData.append("audio", {
        uri: asset.uri,
        name: asset.name,
        type: asset.mimeType ?? "audio/mpeg",
      } as unknown as Blob);

      const resp = await fetch(`${serverUrl.replace(/\/$/, "")}/api/analysis/upload`, {
        method: "POST",
        body: formData,
      });

      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: "فشل الرفع" }));
        setRecordingMsg(`خطأ: ${err.error ?? "فشل الرفع"}`);
      } else {
        const result = await resp.json();
        setRecordingResult(result);
        setRecordingMsg("تم التحليل بنجاح ✓");
        if (Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }
    } catch (e: unknown) {
      setRecordingMsg(`فشل: ${String(e)}`);
    } finally {
      setRecordingUploading(false);
    }
  }

  async function clearData() {
    Alert.alert(
      "مسح جميع البيانات",
      "سيتم مسح إعدادات المزامنة وتاريخ آخر مزامنة من هذا الجهاز. البيانات الموجودة على الخادم لن تُمسح.",
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "مسح",
          style: "destructive",
          onPress: async () => {
            await Promise.all([
              AsyncStorage.removeItem(LAST_SYNC_TS_KEY),
              unregisterBackgroundSync(),
            ]);
            setBgEnabled(false);
            setLastManualSync(null);
            setLastBgSync(null);
            showMsg("تم مسح بيانات المزامنة");
          },
        },
      ],
    );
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
    row: {
      flexDirection: "row" as const,
      justifyContent: "space-between" as const,
      alignItems: "center" as const,
    },
    rowLabel: { fontSize: 14, fontWeight: "600" as const, color: colors.foreground },
    rowSub: { fontSize: 12, color: colors.mutedForeground, marginTop: 2 },
    intervalRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      gap: 8,
      marginTop: 12,
    },
    intervalBtn: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 8,
      borderWidth: 1.5,
    },
    intervalBtnText: { fontSize: 12, fontWeight: "500" as const },
    syncBtn: {
      backgroundColor: colors.primary,
      borderRadius: colors.radius,
      paddingVertical: 13,
      alignItems: "center" as const,
      flexDirection: "row" as const,
      justifyContent: "center" as const,
      gap: 8,
      marginBottom: 10,
    },
    syncBtnText: { fontSize: 15, fontWeight: "600" as const, color: colors.primaryForeground },
    msgBox: {
      backgroundColor: colors.accent,
      borderRadius: colors.radius,
      padding: 10,
      marginBottom: 8,
    },
    msgText: { fontSize: 13, color: colors.accentForeground, textAlign: "center" as const },
    deviceRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    deviceName: { fontSize: 14, fontWeight: "600" as const, color: colors.foreground },
    deviceSub: { fontSize: 12, color: colors.mutedForeground, marginTop: 1 },
    clearBtn: {
      borderWidth: 1.5,
      borderColor: "#ef4444",
      borderRadius: colors.radius,
      paddingVertical: 13,
      alignItems: "center" as const,
      flexDirection: "row" as const,
      justifyContent: "center" as const,
      gap: 8,
    },
    clearBtnText: { fontSize: 14, fontWeight: "600" as const, color: "#ef4444" },
    syncMsg: { fontSize: 12, color: colors.primary, marginTop: 8, textAlign: "center" as const },
    analysisBox: {
      backgroundColor: colors.primary + "10",
      borderRadius: 8,
      padding: 10,
    },
    analysisBadge: { fontSize: 11, fontWeight: "700" as const, marginBottom: 4 },
    analysisText: { fontSize: 13, color: colors.foreground, lineHeight: 19 },
    sentimentBadge: {
      paddingHorizontal: 10, paddingVertical: 3,
      borderRadius: 20,
    },
    sentimentText: { fontSize: 12, fontWeight: "600" as const },
    topicTag: {
      backgroundColor: colors.primary + "15",
      paddingHorizontal: 8, paddingVertical: 3,
      borderRadius: 12,
    },
    topicText: { fontSize: 12, color: colors.primary, fontWeight: "500" as const },
    cardTitle: { fontSize: 14, fontWeight: "600" as const, color: colors.foreground, marginBottom: 4 },
    cardSub: { fontSize: 12, color: colors.mutedForeground, marginBottom: 8, lineHeight: 18 },
    infoBox: {
      backgroundColor: colors.accent,
      borderRadius: colors.radius,
      padding: 10,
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
      {syncMsg !== "" && (
        <View style={s.msgBox} testID="sync-message">
          <Text style={s.msgText}>{syncMsg}</Text>
        </View>
      )}

      {/* Real-time call monitoring — interactive toggle + live telemetry */}
      <Text style={s.section}>مراقبة المكالمات اللحظية</Text>
      <View style={s.card}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Feather
                name="activity"
                size={15}
                color={monitorEnabled ? "#10b981" : colors.mutedForeground}
              />
              <Text style={s.rowLabel}>كاشف نهاية المكالمة</Text>
              <View style={{
                width: 8, height: 8, borderRadius: 4,
                backgroundColor: monitorEnabled ? "#10b981" : colors.muted,
              }} />
            </View>
            <Text style={s.rowSub}>
              {monitorEnabled ? "يعمل — يرصد انتهاء كل مكالمة ويرفع التسجيل للتحليل" : "متوقف"}
            </Text>
          </View>
          <Switch
            value={monitorEnabled}
            onValueChange={toggleMonitoring}
            trackColor={{ false: colors.muted, true: "#10b981" }}
            thumbColor={monitorEnabled ? "#ffffff" : colors.mutedForeground}
          />
        </View>

        {/* Telemetry row */}
        <View style={{ marginTop: 10, gap: 6 }}>
          {lastUploadTime && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Feather name="upload-cloud" size={13} color={colors.mutedForeground} />
              <Text style={s.rowSub}>آخر رفع: {lastUploadTime}</Text>
            </View>
          )}
          {failedUploads > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Feather name="alert-circle" size={13} color="#f59e0b" />
              <Text style={[s.rowSub, { color: "#92400e" }]}>
                رفع فاشل: {failedUploads} مرة
              </Text>
              <TouchableOpacity onPress={handleResetFailedUploads}>
                <Text style={{ fontSize: 11, color: colors.primary }}>إعادة تعيين</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {!folderUri && monitorEnabled && (
          <View style={[s.msgBox, { marginTop: 10, backgroundColor: "#f59e0b15" }]}>
            <Text style={[s.msgText, { color: "#78350f" }]}>
              ⚠ اختر مجلد تسجيلات Cube ACR أدناه لتفعيل الرفع التلقائي
            </Text>
          </View>
        )}
      </View>

      {/* New callers only filter */}
      <Text style={s.section}>فلتر المتصلين</Text>
      <View style={s.card}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Feather name="user-check" size={15} color={newCallersOnly ? colors.primary : colors.mutedForeground} />
              <Text style={s.rowLabel}>متصلون جدد فقط</Text>
            </View>
            <Text style={s.rowSub}>
              {newCallersOnly
                ? "يرفع ويحلّل فقط مكالمات الأرقام الجديدة غير المحفوظة وغير المعروفة"
                : "يرفع ويحلّل جميع المكالمات بغض النظر عن الرقم"}
            </Text>
          </View>
          <Switch
            value={newCallersOnly}
            onValueChange={toggleNewCallersOnly}
            trackColor={{ false: colors.muted, true: colors.primary }}
            thumbColor={newCallersOnly ? colors.primaryForeground : colors.mutedForeground}
            testID="new-callers-only-switch"
          />
        </View>
        {newCallersLast24h !== null && (
          <View style={[s.row, { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }]}>
            <Text style={s.rowSub}>متصلون جدد (آخر 24 ساعة)</Text>
            <Text style={[s.rowLabel, { color: colors.primary }]}>{newCallersLast24h}</Text>
          </View>
        )}
        {newCallersOnly && (
          <View style={[s.infoBox, { marginTop: 10 }]}>
            <Feather name="info" size={13} color={colors.accentForeground} />
            <Text style={[s.infoText, { fontSize: 11 }]}>
              تأكّد من مزامنة جهات الاتصال أولاً حتى لا يُحسب رقم محفوظ كـ"جديد" بالخطأ.
            </Text>
          </View>
        )}
      </View>

      {/* New caller notifications toggle */}
      <Text style={s.section}>الإشعارات</Text>
      <View style={s.card}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Feather
                name="bell"
                size={15}
                color={newCallerNotifications ? colors.primary : colors.mutedForeground}
              />
              <Text style={s.rowLabel}>إشعارات المتصلين الجدد</Text>
            </View>
            <Text style={s.rowSub}>
              {newCallerNotifications
                ? "يُرسل إشعاراً عند اكتمال تحليل مكالمة متصل جديد"
                : "لن تصلك إشعارات عند اكتمال تحليل المتصل الجديد"}
            </Text>
          </View>
          <Switch
            value={newCallerNotifications}
            onValueChange={toggleNewCallerNotifications}
            trackColor={{ false: colors.muted, true: colors.primary }}
            thumbColor={newCallerNotifications ? colors.primaryForeground : colors.mutedForeground}
            testID="new-caller-notifications-switch"
          />
        </View>
      </View>

      <Text style={s.section}>المزامنة اليدوية</Text>
      <View style={s.card}>
        {lastManualSync && (
          <Text style={[s.rowSub, { marginBottom: 10 }]}>آخر مزامنة: {lastManualSync}</Text>
        )}
        <TouchableOpacity
          style={[s.syncBtn, manualSyncing && { opacity: 0.7 }]}
          onPress={runManualSync}
          disabled={manualSyncing}
          testID="manual-sync-btn"
        >
          {manualSyncing ? (
            <ActivityIndicator color={colors.primaryForeground} size="small" />
          ) : (
            <Feather name="refresh-cw" size={18} color={colors.primaryForeground} />
          )}
          <Text style={s.syncBtnText}>
            {manualSyncing ? "جارٍ المزامنة..." : "مزامنة الآن"}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.syncBtn, { backgroundColor: colors.accent, marginBottom: 0 }, fullSyncing && { opacity: 0.7 }]}
          onPress={runFullSync}
          disabled={fullSyncing || manualSyncing}
          testID="full-sync-btn"
        >
          {fullSyncing ? (
            <ActivityIndicator color={colors.accentForeground} size="small" />
          ) : (
            <Feather name="database" size={18} color={colors.accentForeground} />
          )}
          <Text style={[s.syncBtnText, { color: colors.accentForeground }]}>
            {fullSyncing ? "جارٍ جلب السجل الكامل..." : "مزامنة السجل الكامل"}
          </Text>
        </TouchableOpacity>
        <Text style={[s.rowSub, { textAlign: "center", marginTop: 6 }]}>
          يجلب كامل السجل (حتى 5000 مكالمة) — استخدمه مرة واحدة فقط
        </Text>
      </View>

      <Text style={s.section}>مزامنة جهات الاتصال</Text>
      <View style={s.card}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 12 }}>
          <View style={{
            width: 36, height: 36, borderRadius: 10,
            backgroundColor: colors.primary + "15",
            alignItems: "center", justifyContent: "center",
          }}>
            <Feather name="users" size={17} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowLabel}>مزامنة دفتر العناوين</Text>
            <Text style={s.rowSub}>
              يرفع أسماء جهات اتصالك إلى الخادم حتى يُمَيَّز المتصل الجديد من المعروف
            </Text>
            {lastContactSync && (
              <Text style={[s.rowSub, { marginTop: 2, fontStyle: "italic" as const }]}>
                آخر مزامنة: {lastContactSync}
              </Text>
            )}
          </View>
        </View>
        {contactsSyncMsg !== "" && (
          <View style={[s.msgBox, { marginBottom: 10 }]}>
            <Text style={s.msgText}>{contactsSyncMsg}</Text>
          </View>
        )}
        <TouchableOpacity
          style={[s.syncBtn, contactsSyncing && { opacity: 0.7 }]}
          onPress={runContactsSync}
          disabled={contactsSyncing}
          testID="contacts-sync-btn"
        >
          {contactsSyncing ? (
            <ActivityIndicator color={colors.primaryForeground} size="small" />
          ) : (
            <Feather name="book" size={18} color={colors.primaryForeground} />
          )}
          <Text style={s.syncBtnText}>
            {contactsSyncing ? "جارٍ مزامنة جهات الاتصال..." : "مزامنة جهات الاتصال"}
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={s.section}>المزامنة التلقائية</Text>
      <View style={s.card}>
        <View style={s.row}>
          <View>
            <Text style={s.rowLabel}>تفعيل المزامنة التلقائية</Text>
            <Text style={s.rowSub}>
              {bgEnabled ? `مفعّلة — كل ${syncInterval} دقيقة` : "متوقفة"}
            </Text>
            {lastBgSync && (
              <Text style={s.rowSub}>آخر مزامنة تلقائية: {lastBgSync}</Text>
            )}
          </View>
          <Switch
            value={bgEnabled}
            onValueChange={toggleBackgroundSync}
            trackColor={{ false: colors.muted, true: colors.primary }}
            thumbColor={bgEnabled ? colors.primaryForeground : colors.mutedForeground}
            testID="bg-sync-switch"
          />
        </View>

        {bgEnabled && (
          <View style={s.intervalRow}>
            {INTERVALS.map((iv) => (
              <TouchableOpacity
                key={iv.value}
                style={[
                  s.intervalBtn,
                  {
                    backgroundColor: syncInterval === iv.value ? colors.primary + "18" : "transparent",
                    borderColor: syncInterval === iv.value ? colors.primary : colors.border,
                  },
                ]}
                onPress={() => changeInterval(iv.value)}
                testID={`interval-${iv.value}`}
              >
                <Text style={[
                  s.intervalBtnText,
                  { color: syncInterval === iv.value ? colors.primary : colors.mutedForeground },
                ]}>
                  {iv.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>

      <Text style={s.section}>الأجهزة المتصلة</Text>
      <View style={s.card}>
        {!devicesList?.length ? (
          <View style={{ alignItems: "center", paddingVertical: 20 }}>
            <Feather name="smartphone" size={28} color={colors.mutedForeground} />
            <Text style={{ fontSize: 13, color: colors.mutedForeground, marginTop: 8 }}>
              لا توجد أجهزة مسجلة بعد
            </Text>
          </View>
        ) : (
          devicesList.map((device, idx) => (
            <View
              key={device.device_id}
              style={[s.deviceRow, idx === devicesList.length - 1 && { borderBottomWidth: 0 }]}
            >
              <View style={{
                width: 38, height: 38, borderRadius: 10,
                backgroundColor: colors.primary + "18",
                alignItems: "center", justifyContent: "center", marginLeft: 12,
              }}>
                <Feather name="smartphone" size={17} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.deviceName}>{device.device_name ?? device.device_id}</Text>
                {device.owner_name && (
                  <Text style={s.deviceSub}>{device.owner_name}</Text>
                )}
                {device.last_sync && (
                  <Text style={s.deviceSub}>
                    آخر مزامنة: {new Date(device.last_sync).toLocaleDateString("ar")}
                  </Text>
                )}
              </View>
            </View>
          ))
        )}
      </View>

      <Text style={s.section}>مجلد التسجيلات التلقائي</Text>
      <View style={s.card}>
        <Text style={s.cardTitle}>مراقبة مجلد تسجيلات المكالمات</Text>
        <Text style={s.cardSub}>
          اختر المجلد الذي يحفظ فيه هاتفك تسجيلات المكالمات (مثل /Recordings/Call). سنرفع كل تسجيل
          جديد تلقائياً ونحلّله بالذكاء الاصطناعي.
        </Text>

        {folderUri ? (
          <View style={{ marginTop: 8, padding: 8, backgroundColor: "#f1f5f9", borderRadius: 6 }}>
            <Text style={[s.cardSub, { fontSize: 11 }]}>المجلد المختار:</Text>
            <Text style={{ fontSize: 12, color: colors.text, marginTop: 2 }} numberOfLines={2}>
              {shortenFolderUri(folderUri)}
            </Text>
          </View>
        ) : null}

        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
          <TouchableOpacity
            style={[s.syncBtn, { flex: 1 }]}
            onPress={handlePickFolder}
            testID="pick-folder-btn"
          >
            <Feather name="folder" size={17} color={colors.primary} />
            <Text style={s.syncBtnText}>{folderUri ? "تغيير المجلد" : "اختيار المجلد"}</Text>
          </TouchableOpacity>
          {folderUri ? (
            <TouchableOpacity
              style={[s.syncBtn, { flex: 1 }, scanning && { opacity: 0.6 }]}
              onPress={handleScanNow}
              disabled={scanning}
              testID="scan-folder-btn"
            >
              {scanning ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Feather name="upload-cloud" size={17} color={colors.primary} />
              )}
              <Text style={s.syncBtnText}>{scanning ? "جارٍ التحليل..." : "فحص ورفع الآن"}</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {folderUri ? (
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: 12,
              paddingTop: 12,
              borderTopWidth: 1,
              borderTopColor: "#e2e8f0",
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle}>الفحص التلقائي في الخلفية</Text>
              <Text style={[s.cardSub, { fontSize: 11 }]}>
                يفحص المجلد ضمن جدول المزامنة التلقائية
              </Text>
            </View>
            <Switch
              value={autoscan}
              onValueChange={handleToggleAutoscan}
              trackColor={{ true: colors.primary }}
              testID="autoscan-switch"
            />
          </View>
        ) : null}

        {progressDisplayData ? (
          <Animated.View style={{ marginTop: 8, opacity: progressOpacityAnim }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={[s.syncMsg, { color: colors.primary, flex: 1 }]}>
                جارٍ تحليل ملف {progressDisplayData.current} من {progressDisplayData.total}...
              </Text>
              <Text style={{ fontSize: 11, color: colors.primary, fontWeight: "600", marginLeft: 6 }}>
                {Math.round((progressDisplayData.current / progressDisplayData.total) * 100)}%
              </Text>
            </View>
            <Text style={[s.cardSub, { fontSize: 11, marginTop: 2 }]} numberOfLines={1}>
              {progressDisplayData.filename}
            </Text>
            <View style={{ height: 6, backgroundColor: "#e2e8f0", borderRadius: 3, marginTop: 6, overflow: "hidden" }}>
              <Animated.View
                style={{
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: progressFlashAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [colors.primary, "#16a34a"],
                  }),
                  width: progressAnim.interpolate({
                    inputRange: [0, 100],
                    outputRange: ["0%", "100%"],
                    extrapolate: "clamp",
                  }),
                }}
              />
            </View>
          </Animated.View>
        ) : scanMsg !== "" ? (
          <Text style={[s.syncMsg, scanMsg.includes("✓") ? { color: "#16a34a" } : {}]}>
            {scanMsg}
          </Text>
        ) : null}

        {lastScanResult && lastScanResult.errors.length > 0 ? (
          <View style={{ marginTop: 8 }}>
            <Text style={[s.cardSub, { color: "#dc2626" }]}>
              فشل {lastScanResult.failed} ملف:
            </Text>
            {lastScanResult.errors.slice(0, 3).map((err, i) => (
              <Text key={i} style={{ fontSize: 11, color: "#dc2626", marginTop: 2 }}>
                • {err}
              </Text>
            ))}
          </View>
        ) : null}

        {folderUri ? (
          <TouchableOpacity onPress={handleClearFolder} style={{ marginTop: 8 }}>
            <Text style={{ fontSize: 12, color: "#dc2626", textAlign: "center" }}>
              مسح اختيار المجلد
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={s.section}>تحليل التسجيلات</Text>
      <View style={s.card}>
        <Text style={s.cardTitle}>رفع تسجيل مكالمة للتحليل</Text>
        <Text style={s.cardSub}>اختر ملفاً صوتياً لتفريغه وتحليل محتواه بالذكاء الاصطناعي</Text>
        <TouchableOpacity
          style={[s.syncBtn, recordingUploading && { opacity: 0.6 }]}
          onPress={uploadRecordingForAnalysis}
          disabled={recordingUploading}
          testID="upload-recording-btn"
        >
          {recordingUploading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Feather name="upload" size={17} color={colors.primary} />
          )}
          <Text style={s.syncBtnText}>{recordingUploading ? "جارٍ التحليل..." : "اختيار ملف ورفعه"}</Text>
        </TouchableOpacity>
        {recordingMsg !== "" && (
          <Text style={[s.syncMsg, recordingMsg.includes("✓") ? { color: "#16a34a" } : {}]}>
            {recordingMsg}
          </Text>
        )}
        {recordingResult && (
          <View style={{ marginTop: 12, gap: 8 }}>
            {recordingResult.summary ? (
              <View style={s.analysisBox}>
                <Text style={[s.analysisBadge, { color: colors.primary }]}>الملخص</Text>
                <Text style={s.analysisText}>{recordingResult.summary}</Text>
              </View>
            ) : null}
            {recordingResult.sentiment ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={s.cardSub}>المشاعر:</Text>
                <View style={[s.sentimentBadge,
                  recordingResult.sentiment === "إيجابي" ? { backgroundColor: "#dcfce7" } :
                  recordingResult.sentiment === "سلبي" ? { backgroundColor: "#fee2e2" } :
                  { backgroundColor: "#f1f5f9" }
                ]}>
                  <Text style={[s.sentimentText,
                    recordingResult.sentiment === "إيجابي" ? { color: "#16a34a" } :
                    recordingResult.sentiment === "سلبي" ? { color: "#dc2626" } :
                    { color: "#64748b" }
                  ]}>{recordingResult.sentiment}</Text>
                </View>
              </View>
            ) : null}
            {recordingResult.customer_evaluation ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={s.cardSub}>تقييم العميل:</Text>
                <View style={[s.sentimentBadge,
                  recordingResult.customer_evaluation === "مهتم" ? { backgroundColor: "#d1fae5" } :
                  recordingResult.customer_evaluation === "غير_مهتم" ? { backgroundColor: "#fee2e2" } :
                  { backgroundColor: "#fef3c7" }
                ]}>
                  <Text style={[s.sentimentText,
                    recordingResult.customer_evaluation === "مهتم" ? { color: "#065f46" } :
                    recordingResult.customer_evaluation === "غير_مهتم" ? { color: "#dc2626" } :
                    { color: "#92400e" }
                  ]}>
                    {recordingResult.customer_evaluation === "مهتم" ? "مهتم ✅" :
                     recordingResult.customer_evaluation === "غير_مهتم" ? "غير مهتم ❌" : "يحتاج متابعة 🔄"}
                  </Text>
                </View>
              </View>
            ) : null}
            {recordingResult.topics && recordingResult.topics.length > 0 ? (
              <View>
                <Text style={s.cardSub}>المواضيع:</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                  {recordingResult.topics.map((t, i) => (
                    <View key={i} style={s.topicTag}>
                      <Text style={s.topicText}>{t}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
            {recordingResult.action_items && recordingResult.action_items.length > 0 ? (
              <View>
                <Text style={s.cardSub}>الإجراءات المطلوبة:</Text>
                {recordingResult.action_items.map((a, i) => (
                  <Text key={i} style={[s.analysisText, { marginTop: 2 }]}>
                    {i + 1}. {a}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        )}
      </View>

      <Text style={s.section}>بيانات الجهاز</Text>
      <TouchableOpacity style={s.clearBtn} onPress={clearData} testID="clear-data-btn">
        <Feather name="trash-2" size={18} color="#ef4444" />
        <Text style={s.clearBtnText}>مسح بيانات المزامنة المحلية</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
