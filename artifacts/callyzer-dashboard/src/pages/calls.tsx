import { Layout } from "@/components/Layout";
import { useGetCalls, useGetDevices, getGetCallsQueryKey, useGetSheetsStatus } from "@workspace/api-client-react";
import { useState, useRef, useEffect } from "react";
import { useSearch, useLocation } from "wouter";
import {
  Search, Download, ChevronRight, ChevronLeft, UserPlus, PhoneIncoming,
  X, FileText, TrendingUp, TrendingDown, Minus, Sparkles, RefreshCw, Upload,
  Sheet, ExternalLink,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import { useQueryClient } from "@tanstack/react-query";

const CALL_TYPES: Record<string, { label: string; color: string }> = {
  INCOMING: { label: "واردة", color: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" },
  OUTGOING: { label: "صادرة", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  MISSED: { label: "فائتة", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  REJECTED: { label: "مرفوضة", color: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400" },
};

const EVAL_CONFIG: Record<string, { label: string; color: string }> = {
  "مهتم": { label: "مهتم", color: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" },
  "غير_مهتم": { label: "غير مهتم", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  "يحتاج_متابعة": { label: "متابعة", color: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" },
};

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}ث`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}د ${s}ث`;
}

function SentimentIcon({ sentiment }: { sentiment: string | null | undefined }) {
  if (!sentiment) return null;
  if (sentiment === "إيجابي") return <TrendingUp size={13} className="text-emerald-600" />;
  if (sentiment === "سلبي") return <TrendingDown size={13} className="text-red-500" />;
  return <Minus size={13} className="text-gray-400" />;
}

type CallRow = {
  id: number;
  call_id: string;
  phone: string;
  caller_name?: string | null;
  type: string;
  duration: number;
  timestamp: string;
  is_first_call: number;
  device_id?: string | null;
  analysis_id?: number | null;
  analysis_summary?: string | null;
  analysis_sentiment?: string | null;
  analysis_transcript?: string | null;
  analysis_customer_evaluation?: string | null;
  analysis_status?: string | null;
  analysis_error_message?: string | null;
};

function AnalysisStatusBadge({ status }: { status?: string | null }) {
  if (!status) {
    return <span className="text-muted-foreground/30 text-xs">—</span>;
  }
  if (status === "done") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
        مكتمل
      </span>
    );
  }
  if (status === "pending") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
        <RefreshCw size={9} className="animate-spin" />
        جارٍ
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">
        <span className="w-1.5 h-1.5 rounded-full bg-red-500 inline-block" />
        فشل
      </span>
    );
  }
  return <span className="text-muted-foreground/30 text-xs">—</span>;
}

function AnalysisModal({ call, onClose }: { call: CallRow; onClose: () => void }) {
  const evalInfo = call.analysis_customer_evaluation
    ? EVAL_CONFIG[call.analysis_customer_evaluation]
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" onClick={onClose}>
      <div
        className="bg-card border border-border rounded-2xl w-full max-w-lg max-h-[85vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div>
            {call.caller_name && (
              <p className="font-semibold text-foreground">{call.caller_name}</p>
            )}
            <p className={`font-mono mt-0.5 ${call.caller_name ? "text-xs text-muted-foreground" : "font-semibold text-foreground"}`}>{call.phone}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted transition-colors">
            <X size={18} className="text-muted-foreground" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            {call.analysis_sentiment && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-muted text-foreground">
                <SentimentIcon sentiment={call.analysis_sentiment} />
                {call.analysis_sentiment}
              </span>
            )}
            {evalInfo && (
              <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${evalInfo.color}`}>
                {evalInfo.label}
              </span>
            )}
          </div>

          {call.analysis_summary && (
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4">
              <p className="text-xs font-semibold text-primary mb-2 flex items-center gap-1">
                <Sparkles size={12} /> الملخص
              </p>
              <p className="text-sm text-foreground leading-relaxed">{call.analysis_summary}</p>
            </div>
          )}

          {call.analysis_transcript && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2 flex items-center gap-1">
                <FileText size={12} /> النص المفرَّغ
              </p>
              <div className="bg-muted/50 rounded-xl p-4 text-sm text-foreground leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto">
                {call.analysis_transcript}
              </div>
            </div>
          )}

          {!call.analysis_id && (
            <p className="text-center text-muted-foreground text-sm py-4">
              لا يوجد تحليل ذكاء اصطناعي لهذه المكالمة بعد
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CallsPage() {
  const search_ = useSearch();
  const [, navigate] = useLocation();
  const urlParams = new URLSearchParams(search_);
  const initialFirstOnly = urlParams.get("first_only") === "true";

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("");
  const [firstOnly, setFirstOnly] = useState(initialFirstOnly);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [analysisStatusFilter, setAnalysisStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selectedCall, setSelectedCall] = useState<CallRow | null>(null);
  const [retryingCallId, setRetryingCallId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const retryFileInputRef = useRef<HTMLInputElement>(null);
  const retryTargetCallId = useRef<string | null>(null);
  const queryClient = useQueryClient();

  const params = {
    search: search || undefined,
    type: (typeFilter || undefined) as "INCOMING" | "OUTGOING" | "MISSED" | "REJECTED" | undefined,
    device_id: deviceFilter || undefined,
    first_only: firstOnly || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    analysis_status: (analysisStatusFilter || undefined) as "pending" | "done" | "failed" | undefined,
    page,
    limit: 25,
  };

  const { data, isLoading } = useGetCalls(params, {
    query: { queryKey: getGetCallsQueryKey(params) },
  });

  const hasPending = (data?.calls as CallRow[] | undefined)?.some(
    (c) => c.analysis_status === "pending",
  );

  useEffect(() => {
    if (!hasPending) return;
    const interval = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: getGetCallsQueryKey(params) });
    }, 5000);
    return () => clearInterval(interval);
  }, [hasPending, queryClient]);

  const { data: devices } = useGetDevices();
  const { data: sheetsStatus } = useGetSheetsStatus();

  const totalPages = data ? Math.ceil(data.total / 25) : 1;

  const handleExportCsv = () => {
    const q = new URLSearchParams();
    if (search) q.set("search", search);
    if (typeFilter) q.set("type", typeFilter);
    if (deviceFilter) q.set("device_id", deviceFilter);
    if (firstOnly) q.set("first_only", "true");
    if (dateFrom) q.set("date_from", dateFrom);
    if (dateTo) q.set("date_to", dateTo);
    if (analysisStatusFilter) q.set("analysis_status", analysisStatusFilter);
    window.open(`/api/export/csv?${q.toString()}`, "_blank");
  };

  async function handleRetryClick(e: React.MouseEvent, callId: string) {
    e.stopPropagation();
    setRetryError(null);
    retryTargetCallId.current = callId;
    setRetryingCallId(callId);
    try {
      const resp = await fetch(`/api/analysis/retry/${encodeURIComponent(callId)}`, {
        method: "POST",
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error ?? "حدث خطأ أثناء إعادة التحليل");
      }
      const body = await resp.json() as { needs_upload?: boolean; status?: string };
      if (body.needs_upload) {
        setRetryingCallId(null);
        retryFileInputRef.current?.click();
        return;
      }
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: getGetCallsQueryKey(params) });
        setRetryingCallId(null);
      }, 3000);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : "حدث خطأ");
      setRetryingCallId(null);
    }
  }

  const handleExportNewCallersCsv = () => {
    const q = new URLSearchParams();
    if (deviceFilter) q.set("device_id", deviceFilter);
    if (dateFrom) q.set("date_from", dateFrom);
    if (dateTo) q.set("date_to", dateTo);
    window.open(`/api/export/new-callers-csv?${q.toString()}`, "_blank");
  };

  async function handleRetryFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !retryTargetCallId.current) return;
    const callId = retryTargetCallId.current;
    setRetryingCallId(callId);
    setRetryError(null);
    try {
      const formData = new FormData();
      formData.append("audio", file);
      const resp = await fetch(`/api/analysis/retry/${encodeURIComponent(callId)}`, {
        method: "POST",
        body: formData,
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error ?? "حدث خطأ أثناء إعادة التحليل");
      }
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: getGetCallsQueryKey(params) });
        setRetryingCallId(null);
      }, 3000);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : "حدث خطأ");
      setRetryingCallId(null);
    }
    if (e.target) e.target.value = "";
  }

  const isNewCallersActive = firstOnly;

  function activateNewCallers() {
    setFirstOnly((prev) => !prev);
    setPage(1);
  }

  return (
    <Layout title="جميع المكالمات">
      {selectedCall && (
        <AnalysisModal call={selectedCall} onClose={() => setSelectedCall(null)} />
      )}

      <input
        ref={retryFileInputRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.wav,.ogg,.webm,.aac,.flac,.mp4"
        className="hidden"
        onChange={handleRetryFileChange}
      />

      {retryError && (
        <div className="flex items-center justify-between gap-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl px-4 py-3 text-sm mb-2">
          <span>{retryError}</span>
          <button onClick={() => setRetryError(null)} className="shrink-0 hover:opacity-70 transition-opacity">
            <X size={15} />
          </button>
        </div>
      )}

      <div className="space-y-4">
        <div className="flex flex-wrap gap-2 mb-1">
          <button
            data-testid="quick-filter-new-incoming"
            onClick={activateNewCallers}
            className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold border transition-all ${
              isNewCallersActive
                ? "bg-primary text-primary-foreground border-primary shadow-md"
                : "bg-card border-card-border text-foreground hover:border-primary/60 hover:bg-primary/5"
            }`}
          >
            <UserPlus size={14} />
            متصلون جدد
            {isNewCallersActive && data && (
              <span className="bg-primary-foreground/20 text-primary-foreground rounded-full text-[11px] px-1.5 py-0.5 font-bold">
                {data.total}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap gap-3 bg-card border border-card-border rounded-xl p-4 shadow-sm">
          <div className="relative flex-1 min-w-48">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              data-testid="search-calls"
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="بحث بالاسم أو الرقم..."
              className="w-full bg-background border border-input rounded-lg pr-9 pl-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <select
            data-testid="filter-type"
            value={typeFilter}
            onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
            className="bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="">جميع الأنواع</option>
            <option value="INCOMING">واردة</option>
            <option value="OUTGOING">صادرة</option>
            <option value="MISSED">فائتة</option>
            <option value="REJECTED">مرفوضة</option>
          </select>

          <select
            data-testid="filter-device"
            value={deviceFilter}
            onChange={(e) => { setDeviceFilter(e.target.value); setPage(1); }}
            className="bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="">جميع الأجهزة</option>
            {devices?.map((d) => (
              <option key={d.device_id} value={d.device_id}>
                {d.device_name ?? d.device_id}
              </option>
            ))}
          </select>

          <select
            data-testid="filter-analysis-status"
            value={analysisStatusFilter}
            onChange={(e) => { setAnalysisStatusFilter(e.target.value); setPage(1); }}
            className="bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="">حالة التحليل: الكل</option>
            <option value="pending">جارٍ</option>
            <option value="done">مكتمل</option>
            <option value="failed">فشل</option>
          </select>

          <input
            data-testid="filter-date-from"
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            className="bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <input
            data-testid="filter-date-to"
            type="date"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
            className="bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              data-testid="filter-first-only"
              type="checkbox"
              checked={firstOnly}
              onChange={(e) => { setFirstOnly(e.target.checked); setPage(1); }}
              className="accent-primary"
            />
            <span>متصلون جدد فقط</span>
          </label>

          <button
            data-testid="export-new-callers-csv-btn"
            onClick={handleExportNewCallersCsv}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm hover:opacity-90 transition-opacity"
          >
            <UserPlus size={14} />
            تصدير المتصلين الجدد
          </button>

          <button
            data-testid="export-csv-btn"
            onClick={handleExportCsv}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm hover:opacity-90 transition-opacity"
          >
            <Download size={14} />
            تصدير CSV
          </button>

          {sheetsStatus?.connected && sheetsStatus.spreadsheetUrl && (
            <a
              href={sheetsStatus.spreadsheetUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="open-sheet-link"
              className="flex items-center gap-1.5 text-xs px-3 py-2 bg-emerald-600 text-white rounded-lg hover:opacity-90 transition-opacity"
            >
              <Sheet size={13} />
              فتح Google Sheet ↗
            </a>
          )}
        </div>

        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-border flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              {isLoading ? "..." : `${data?.total ?? 0} مكالمة`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="calls-table">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المتصل</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">النوع</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المدة</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">التحليل</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المشاعر</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">تقييم العميل</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground max-w-[200px]">الملخص</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">التاريخ</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الجهاز</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i} className="border-b border-border/60">
                        {Array.from({ length: 10 }).map((__, j) => (
                          <td key={j} className="px-4 py-3">
                            <div className="h-4 bg-muted rounded animate-pulse w-20" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : (data?.calls as CallRow[] | undefined)?.map((call) => {
                      const typeInfo = CALL_TYPES[call.type] ?? CALL_TYPES.INCOMING;
                      const evalInfo = call.analysis_customer_evaluation
                        ? EVAL_CONFIG[call.analysis_customer_evaluation]
                        : null;
                      return (
                        <tr
                          key={call.id}
                          data-testid={`call-row-${call.id}`}
                          onClick={() => setSelectedCall(call)}
                          className={`border-b border-border/60 hover:bg-muted/20 transition-colors cursor-pointer ${call.is_first_call ? "bg-accent/20" : ""}`}
                        >
                          <td className="px-4 py-3">
                            <div className="flex flex-col gap-0.5">
                              {call.caller_name ? (
                                <span className="flex items-center gap-2">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      navigate(`/contacts?phone=${encodeURIComponent(call.phone)}`);
                                    }}
                                    className="font-medium text-primary hover:underline underline-offset-2 text-right"
                                  >
                                    {call.caller_name}
                                  </button>
                                  {call.is_first_call === 1 && (
                                    <span className="text-[10px] bg-primary text-primary-foreground rounded-full px-1.5 py-0.5">
                                      جديد
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="flex items-center gap-2">
                                  {call.is_first_call === 1 && (
                                    <span className="text-[10px] bg-primary text-primary-foreground rounded-full px-1.5 py-0.5">
                                      جديد
                                    </span>
                                  )}
                                </span>
                              )}
                              <span className="font-mono text-xs text-muted-foreground">{call.phone}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`text-xs font-medium px-2 py-1 rounded-full ${typeInfo.color}`}>
                              {typeInfo.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{formatDuration(call.duration)}</td>
                          <td className="px-4 py-3">
                            <AnalysisStatusBadge status={call.analysis_status} />
                          </td>
                          <td className="px-4 py-3">
                            {call.analysis_sentiment ? (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <SentimentIcon sentiment={call.analysis_sentiment} />
                                {call.analysis_sentiment}
                              </span>
                            ) : (
                              <span className="text-muted-foreground/30 text-xs">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {evalInfo ? (
                              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${evalInfo.color}`}>
                                {evalInfo.label}
                              </span>
                            ) : (
                              <span className="text-muted-foreground/30 text-xs">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 max-w-[200px]">
                            {call.analysis_summary ? (
                              <span className="text-xs text-muted-foreground line-clamp-2 leading-relaxed" title={call.analysis_summary}>
                                {call.analysis_summary.length > 80
                                  ? call.analysis_summary.slice(0, 80) + "…"
                                  : call.analysis_summary}
                              </span>
                            ) : (
                              <span className="text-muted-foreground/30 text-xs">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground text-xs">
                            {formatDistanceToNow(new Date(call.timestamp), { addSuffix: true, locale: ar })}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground text-xs">{call.device_id ?? "—"}</td>
                          <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                            {!call.analysis_id && (
                              retryingCallId === call.call_id ? (
                                <span className="inline-flex items-center gap-1.5 text-xs text-primary/70 whitespace-nowrap">
                                  <RefreshCw size={12} className="animate-spin" />
                                  جارٍ التحليل…
                                </span>
                              ) : (
                                <button
                                  data-testid={`retry-analysis-${call.call_id}`}
                                  onClick={(e) => handleRetryClick(e, call.call_id)}
                                  title="إعادة تحليل — سيُطلب منك رفع الملف الصوتي"
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors whitespace-nowrap"
                                >
                                  <Upload size={11} />
                                  إعادة تحليل
                                </button>
                              )
                            )}
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-5 py-3 border-t border-border">
              <button
                data-testid="page-prev"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
              >
                <ChevronRight size={16} />
                السابق
              </button>
              <span className="text-sm text-muted-foreground">
                صفحة {page} من {totalPages}
              </span>
              <button
                data-testid="page-next"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
              >
                التالي
                <ChevronLeft size={16} />
              </button>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
