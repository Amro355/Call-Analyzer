import { useState, useRef, useCallback, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, Link } from "wouter";
import { Layout } from "@/components/Layout";
import { useAnalysisNotifier } from "@/contexts/AnalysisNotifierContext";
import { useGetCleanupStatus } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import {
  Upload,
  Mic,
  FileAudio,
  ChevronDown,
  ChevronUp,
  CheckCircle,
  AlertCircle,
  Clock,
  Hash,
  Sparkles,
  Loader2,
  TrendingUp,
  TrendingDown,
  Minus,
  RefreshCw,
  XCircle,
  Trash2,
  HardDrive,
  Search,
  X,
  Pencil,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";

interface AnalysisResult {
  id: number;
  phone: string | null;
  caller_name: string | null;
  call_id: string | null;
  filename: string | null;
  transcription: string | null;
  summary: string | null;
  sentiment: string | null;
  topics: string[];
  action_items: string[];
  language: string | null;
  customer_evaluation: string | null;
  status: "pending" | "done" | "failed";
  error_message: string | null;
  audio_object_path: string | null;
  has_stored_audio?: boolean;
  created_at: string;
}

async function fetchAnalyses(): Promise<AnalysisResult[]> {
  const res = await fetch("/api/analysis");
  if (!res.ok) throw new Error("فشل تحميل التحليلات");
  return res.json();
}

async function fetchStorageFiles(): Promise<{ objectPath: string; isOrphaned: boolean }[]> {
  const res = await fetch("/api/analysis/audio/storage-list");
  if (!res.ok) return [];
  const body = await res.json();
  return body.files ?? [];
}

async function uploadRecording(formData: FormData): Promise<{ pending_id: number; filename: string; call_id: string | null }> {
  const res = await fetch("/api/analysis/upload", {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "فشل الرفع" }));
    throw new Error(err.error ?? "فشل الرفع");
  }
  const body = await res.json();
  return { pending_id: body.pending_id, filename: body.filename, call_id: body.call_id ?? null };
}

async function retryAnalysis(call_id: string, file: File): Promise<void> {
  const fd = new FormData();
  fd.append("audio", file);
  const res = await fetch(`/api/analysis/retry/${encodeURIComponent(call_id)}`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "فشل إعادة المحاولة" }));
    throw new Error(err.error ?? "فشل إعادة المحاولة");
  }
}

async function autoRetryAnalysis(call_id: string): Promise<{ needs_upload: boolean }> {
  const res = await fetch(`/api/analysis/retry/${encodeURIComponent(call_id)}`, { method: "POST" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "فشل إعادة المحاولة" }));
    throw new Error(err.error ?? "فشل إعادة المحاولة");
  }
  const body = await res.json();
  return { needs_upload: !!body.needs_upload };
}

const EVAL_CONFIG: Record<string, { label: string; color: string }> = {
  "مهتم": { label: "مهتم", color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300" },
  "غير_مهتم": { label: "غير مهتم", color: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300" },
  "يحتاج_متابعة": { label: "يحتاج متابعة", color: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" },
};

function EvaluationBadge({ evaluation }: { evaluation: string | null }) {
  if (!evaluation) return null;
  const info = EVAL_CONFIG[evaluation];
  if (!info) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold", info.color)}>
      {info.label}
    </span>
  );
}

function SentimentBadge({ sentiment }: { sentiment: string | null }) {
  if (!sentiment) return null;
  const map: Record<string, { color: string; icon: JSX.Element; label: string }> = {
    "إيجابي": { color: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300", icon: <TrendingUp size={12} />, label: "إيجابي" },
    "سلبي": { color: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300", icon: <TrendingDown size={12} />, label: "سلبي" },
    "محايد": { color: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300", icon: <Minus size={12} />, label: "محايد" },
  };
  const info = map[sentiment] ?? map["محايد"];
  return (
    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium", info.color)}>
      {info.icon}
      {info.label}
    </span>
  );
}

function PendingAnalysisCard({ item }: { item: AnalysisResult }) {
  return (
    <div className="bg-card border border-amber-200 dark:border-amber-800/40 rounded-xl p-5">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center flex-shrink-0">
          <Loader2 size={16} className="text-amber-600 dark:text-amber-400 animate-spin" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground truncate">{item.filename ?? "تسجيل صوتي"}</p>
          <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1 mt-0.5">
            <Clock size={11} />
            جارٍ التفريغ والتحليل...
          </p>
        </div>
        {item.phone && (
          <Link
            href={`/customer/${encodeURIComponent(item.phone)}`}
            onClick={(e) => e.stopPropagation()}
            className="text-xs bg-muted text-muted-foreground hover:bg-primary/10 hover:text-primary px-2 py-0.5 rounded-full flex items-center gap-1 flex-shrink-0 transition-colors"
            title="عرض صفحة العميل"
          >
            <Hash size={10} />
            {item.caller_name ? `${item.caller_name} · ${item.phone}` : item.phone}
          </Link>
        )}
      </div>
    </div>
  );
}

function FailedAnalysisCard({ item, onRetry, onAutoRetry, onDismiss }: {
  item: AnalysisResult;
  onRetry: (item: AnalysisResult, file: File) => void;
  onAutoRetry: (item: AnalysisResult) => void;
  onDismiss: (item: AnalysisResult) => void;
}) {
  const retryInputRef = useRef<HTMLInputElement>(null);

  const handleRetryFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onRetry(item, file);
    e.target.value = "";
  };

  return (
    <div className="bg-card border border-red-200 dark:border-red-800/40 rounded-xl p-5 space-y-3">
      <input ref={retryInputRef} type="file" accept=".mp3,.m4a,.wav,.ogg,.webm,.aac,.flac,.mp4" className="hidden" onChange={handleRetryFile} />
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg bg-red-100 dark:bg-red-900/30 flex items-center justify-center flex-shrink-0">
          <XCircle size={16} className="text-red-600 dark:text-red-400" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-foreground truncate">{item.filename ?? "تسجيل صوتي"}</p>
          <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1 mt-0.5">
            <AlertCircle size={11} />
            فشل التحليل
          </p>
          {item.error_message && (
            <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{item.error_message}</p>
          )}
        </div>
        <div className="flex flex-col gap-1.5 flex-shrink-0">
          {item.has_stored_audio ? (
            <button
              onClick={() => onAutoRetry(item)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary text-white hover:bg-primary/90 transition-colors"
            >
              <RefreshCw size={12} />
              إعادة المحاولة
            </button>
          ) : (
            <button
              onClick={() => retryInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary text-white hover:bg-primary/90 transition-colors"
            >
              <RefreshCw size={12} />
              رفع وإعادة المحاولة
            </button>
          )}
          <button
            onClick={() => onDismiss(item)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-muted text-muted-foreground hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-900/30 dark:hover:text-red-400 transition-colors"
          >
            <Trash2 size={12} />
            إغلاق
          </button>
        </div>
      </div>
      {item.has_stored_audio && (
        <audio
          controls
          className="w-full h-8"
          src={`/api/analysis/audio/${item.id}`}
          preload="none"
        />
      )}
    </div>
  );
}

function AnalysisCard({ item, onDelete }: { item: AnalysisResult; onDelete: (item: AnalysisResult) => void }) {
  const [showTranscript, setShowTranscript] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState(item.caller_name ?? "");
  const [displayName, setDisplayName] = useState(item.caller_name ?? "");
  const [savingName, setSavingName] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const handleEditName = () => {
    setNameValue(displayName);
    setEditingName(true);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  };

  const handleSaveName = async () => {
    if (!item.phone) return;
    const trimmed = nameValue.trim();
    setSavingName(true);
    try {
      await fetch("/api/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: item.phone, name: trimmed || null }),
      });
      setDisplayName(trimmed);
    } finally {
      setSavingName(false);
      setEditingName(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") handleSaveName();
    if (e.key === "Escape") setEditingName(false);
  };

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
            <FileAudio size={16} className="text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground truncate">{item.filename ?? "تسجيل صوتي"}</p>
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Clock size={11} />
              {new Date(item.created_at).toLocaleString("ar-SA")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
          {item.phone && (
            <div className="flex items-center gap-1">
              {editingName ? (
                <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Hash size={10} />
                  <input
                    ref={nameInputRef}
                    value={nameValue}
                    onChange={(e) => setNameValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onBlur={handleSaveName}
                    placeholder={item.phone}
                    className="bg-background border border-primary/40 rounded px-1 py-0 text-xs w-24 outline-none focus:border-primary"
                    disabled={savingName}
                  />
                  <button
                    onMouseDown={(e) => { e.preventDefault(); handleSaveName(); }}
                    className="text-primary hover:text-primary/80 transition-colors"
                    title="حفظ"
                    disabled={savingName}
                  >
                    {savingName ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />}
                  </button>
                </span>
              ) : (
                <>
                  <Link
                    href={`/customer/${encodeURIComponent(item.phone)}`}
                    onClick={(e) => e.stopPropagation()}
                    className="text-xs bg-muted text-muted-foreground hover:bg-primary/10 hover:text-primary px-2 py-0.5 rounded-full flex items-center gap-1 transition-colors"
                    title="عرض صفحة العميل"
                  >
                    <Hash size={10} />
                    {displayName ? `${displayName} · ${item.phone}` : item.phone}
                  </Link>
                  <button
                    onClick={handleEditName}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                    title="تعديل الاسم"
                  >
                    <Pencil size={10} />
                  </button>
                </>
              )}
            </div>
          )}
          <SentimentBadge sentiment={item.sentiment} />
          <EvaluationBadge evaluation={item.customer_evaluation} />
          <button
            onClick={() => onDelete(item)}
            className="p-1.5 rounded-lg text-muted-foreground hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-400 transition-colors"
            title="حذف"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {item.summary && (
        <div className="bg-primary/5 border border-primary/10 rounded-lg p-3">
          <p className="text-xs font-semibold text-primary mb-1 flex items-center gap-1">
            <Sparkles size={12} />
            الملخص
          </p>
          <p className="text-sm text-foreground leading-relaxed">{item.summary}</p>
        </div>
      )}

      {item.topics.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-2">المواضيع</p>
          <div className="flex flex-wrap gap-1.5">
            {item.topics.map((t, i) => (
              <span key={i} className="text-xs bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">
                {t}
              </span>
            ))}
          </div>
        </div>
      )}

      {item.action_items.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-2 flex items-center gap-1">
            <CheckCircle size={12} />
            الإجراءات المطلوبة
          </p>
          <ul className="space-y-1">
            {item.action_items.map((a, i) => (
              <li key={i} className="text-sm text-foreground flex items-start gap-2">
                <span className="mt-0.5 w-4 h-4 rounded-full bg-primary/10 text-primary text-xs flex items-center justify-center flex-shrink-0 font-semibold">{i + 1}</span>
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      {item.transcription && (
        <div>
          <button
            onClick={() => setShowTranscript((v) => !v)}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            {showTranscript ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            {showTranscript ? "إخفاء النص المفرَّغ" : "عرض النص المفرَّغ"}
          </button>
          {showTranscript && (
            <div className="mt-2 bg-muted/50 rounded-lg p-3 text-sm text-foreground leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto">
              {item.transcription}
            </div>
          )}
        </div>
      )}

      {item.has_stored_audio && (
        <div className="border-t border-border pt-3">
          <p className="text-xs text-muted-foreground mb-2 flex items-center gap-1">
            <FileAudio size={12} />
            التسجيل الصوتي
          </p>
          <audio
            controls
            className="w-full h-9"
            src={`/api/analysis/audio/${item.id}`}
            preload="none"
          />
        </div>
      )}
    </div>
  );
}

export default function RecordingAnalysisPage() {
  const qc = useQueryClient();
  const { clearNewlyCompleted } = useAnalysisNotifier();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [phone, setPhone] = useState("");
  const [uploadedPendingId, setUploadedPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [phoneFilter, setPhoneFilter] = useState("");

  useEffect(() => {
    clearNewlyCompleted();
  }, []);

  const { data: analyses = [], isLoading } = useQuery({
    queryKey: ["analyses"],
    queryFn: fetchAnalyses,
    // Auto-poll every 5s while any analyses are still pending
    refetchInterval: (query) => {
      const data = query.state.data as AnalysisResult[] | undefined;
      return data?.some((a) => a.status === "pending") ? 5000 : false;
    },
  });

  const { data: cleanupStatus } = useGetCleanupStatus({ query: { staleTime: 60_000 } });

  const { data: storageFiles = [] } = useQuery({
    queryKey: ["storageFiles"],
    queryFn: fetchStorageFiles,
    staleTime: 30_000,
  });

  const orphanedFiles = storageFiles.filter((f) => f.isOrphaned);

  const mutation = useMutation({
    mutationFn: uploadRecording,
    onSuccess: (data) => {
      setUploadedPendingId(data.pending_id);
      setSelectedFile(null);
      setPhone("");
      setError(null);
      qc.invalidateQueries({ queryKey: ["analyses"] });
    },
    onError: (e: Error) => {
      setError(e.message);
    },
  });

  const retryMutation = useMutation({
    mutationFn: ({ item, file }: { item: AnalysisResult; file: File }) =>
      item.call_id
        ? retryAnalysis(item.call_id, file)
        : uploadRecording((() => { const fd = new FormData(); fd.append("audio", file); if (item.phone) fd.append("phone", item.phone); return fd; })()).then(() => undefined),
    onSuccess: () => {
      setRetryError(null);
      qc.invalidateQueries({ queryKey: ["analyses"] });
    },
    onError: (e: Error) => {
      setRetryError(e.message);
    },
  });

  const autoRetryMutation = useMutation({
    mutationFn: ({ item }: { item: AnalysisResult }) =>
      item.call_id ? autoRetryAnalysis(item.call_id) : Promise.reject(new Error("لا يوجد call_id")),
    onSuccess: () => {
      setRetryError(null);
      qc.invalidateQueries({ queryKey: ["analyses"] });
    },
    onError: (e: Error) => {
      setRetryError(e.message);
    },
  });

  const dismissMutation = useMutation({
    mutationFn: (item: AnalysisResult) =>
      fetch(`/api/analysis/${item.id}`, { method: "DELETE" }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "فشل الحذف");
        return r.json() as Promise<{ deleted: boolean; audioDeleted: boolean; audioError: string | null }>;
      }),
    onSuccess: (data, item) => {
      qc.invalidateQueries({ queryKey: ["analyses"] });
      qc.invalidateQueries({ queryKey: ["storageFiles"] });
      if (item.audio_object_path) {
        if (data.audioDeleted) {
          toast({ title: "تم الحذف", description: "حُذف سجل التحليل والملف الصوتي المرتبط به" });
        } else if (data.audioError) {
          toast({
            title: "تم حذف السجل",
            description: "لم يتمكن النظام من حذف الملف الصوتي — قد يظهر في قائمة الملفات اليتيمة",
            variant: "destructive",
          });
        }
      } else {
        toast({ title: "تم الحذف", description: "حُذف سجل التحليل بنجاح" });
      }
    },
    onError: (e: Error) => {
      toast({ title: "خطأ", description: e.message, variant: "destructive" });
    },
  });

  const deleteAllMutation = useMutation({
    mutationFn: () =>
      fetch("/api/analysis/all", { method: "DELETE" }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "فشل الحذف");
        return r.json() as Promise<{ deleted: number }>;
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["analyses"] });
      qc.invalidateQueries({ queryKey: ["storageFiles"] });
    },
  });

  const handleRetry = useCallback((item: AnalysisResult, file: File) => {
    retryMutation.mutate({ item, file });
  }, [retryMutation]);

  const handleAutoRetry = useCallback((item: AnalysisResult) => {
    autoRetryMutation.mutate({ item });
  }, [autoRetryMutation]);

  const handleDismiss = useCallback((item: AnalysisResult) => {
    dismissMutation.mutate(item);
  }, [dismissMutation]);

  const handleDelete = useCallback((item: AnalysisResult) => {
    dismissMutation.mutate(item);
  }, [dismissMutation]);

  const handleDeleteAll = useCallback(() => {
    if (window.confirm(`حذف جميع التحليلات (${analyses.length})؟`)) {
      deleteAllMutation.mutate();
    }
  }, [deleteAllMutation, analyses.length]);

  // Auto-analyze immediately on file selection — no separate button press needed.
  const handleFile = useCallback((file: File) => {
    setSelectedFile(file);
    setUploadedPendingId(null);
    setError(null);
    const fd = new FormData();
    fd.append("audio", file);
    if (phone.trim()) fd.append("phone", phone.trim());
    mutation.mutate(fd);
  }, [phone, mutation]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const analyzeOrphanMutation = useMutation({
    mutationFn: (objectPath: string) =>
      fetch("/api/analysis/analyze-orphan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objectPath }),
      }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "فشل التحليل");
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["analyses"] });
      qc.invalidateQueries({ queryKey: ["storageFiles"] });
    },
  });

  const deleteOrphanMutation = useMutation({
    mutationFn: (objectPath: string) =>
      fetch(`/api/analysis/audio/orphan?path=${encodeURIComponent(objectPath)}`, {
        method: "DELETE",
      }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "فشل الحذف");
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["storageFiles"] });
    },
  });

  const deleteAllOrphansMutation = useMutation({
    mutationFn: () =>
      fetch("/api/analysis/audio/orphans/all", {
        method: "DELETE",
      }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "فشل حذف الكل");
        return r.json() as Promise<{ deleted: number }>;
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["storageFiles"] });
    },
  });

  return (
    <Layout title="تحليل التسجيلات">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Clock size={14} />
              سجل التحليلات
              {analyses.length > 0 && (
                <span className="bg-primary/10 text-primary text-xs px-2 py-0.5 rounded-full">{analyses.length}</span>
              )}
            </h3>
            {analyses.length > 0 && (
              <button
                onClick={handleDeleteAll}
                disabled={deleteAllMutation.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800/40 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors disabled:opacity-50"
              >
                {deleteAllMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                حذف الكل
              </button>
            )}
          </div>

          {analyses.length > 0 && (
            <div className="relative mb-4">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={phoneFilter}
                onChange={(e) => setPhoneFilter(e.target.value)}
                placeholder="ابحث برقم العميل..."
                className="w-full bg-background border border-border rounded-lg pr-9 pl-8 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                dir="ltr"
              />
              {phoneFilter && (
                <button
                  onClick={() => setPhoneFilter("")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {isLoading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
              <Loader2 size={18} className="animate-spin" />
              جارٍ التحميل...
            </div>
          ) : analyses.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-10 text-center">
              <Mic size={36} className="text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground text-sm">لا توجد تحليلات بعد</p>
              <p className="text-muted-foreground/60 text-xs mt-1">ارفع تسجيلاً للبدء</p>
            </div>
          ) : (() => {
            const filtered = phoneFilter.trim()
              ? analyses.filter((a) => a.phone?.includes(phoneFilter.trim()) || a.filename?.includes(phoneFilter.trim()) || a.caller_name?.includes(phoneFilter.trim()))
              : analyses;
            if (filtered.length === 0) return (
              <div className="bg-card border border-border rounded-xl p-8 text-center">
                <Search size={28} className="text-muted-foreground/30 mx-auto mb-2" />
                <p className="text-muted-foreground text-sm">لا توجد نتائج للرقم "{phoneFilter}"</p>
              </div>
            );
            return (
              <div className="space-y-3">
                {filtered.map((item) => {
                  const status = item.status ?? "done";
                  if (status === "pending") return <PendingAnalysisCard key={item.id} item={item} />;
                  if (status === "failed") return <FailedAnalysisCard key={item.id} item={item} onRetry={handleRetry} onAutoRetry={handleAutoRetry} onDismiss={handleDismiss} />;
                  return <AnalysisCard key={item.id} item={item} onDelete={handleDelete} />;
                })}
              </div>
            );
          })()}
        </div>

        <div className="bg-card border border-border rounded-xl p-6">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
              <Mic size={20} className="text-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">رفع تسجيل للتحليل</h2>
              <p className="text-sm text-muted-foreground">ارفع ملف صوتي للمكالمة وسيتم تفريغه وتحليله بالذكاء الاصطناعي</p>
            </div>
          </div>

          <div
            className={cn(
              "border-2 border-dashed rounded-xl p-8 text-center transition-colors cursor-pointer",
              dragOver ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-muted/30",
              selectedFile && "border-primary/40 bg-primary/5"
            )}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.m4a,.wav,.ogg,.webm,.aac,.flac,.mp4"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
            />
            {selectedFile ? (
              <div className="flex flex-col items-center gap-2">
                <FileAudio size={40} className="text-primary" />
                <p className="font-medium text-foreground">{selectedFile.name}</p>
                <p className="text-sm text-muted-foreground">{(selectedFile.size / (1024 * 1024)).toFixed(2)} MB</p>
                <p className="text-xs text-muted-foreground">اضغط لاختيار ملف آخر</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Upload size={40} className="text-muted-foreground/50" />
                <p className="font-medium text-foreground">اسحب الملف هنا أو اضغط للاختيار</p>
                <p className="text-sm text-muted-foreground">MP3, M4A, WAV, AAC, OGG — حتى 50 ميغابايت</p>
              </div>
            )}
          </div>

          <div className="mt-4">
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="رقم الهاتف (اختياري) — أضِفه قبل اختيار الملف"
              className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              dir="ltr"
            />
          </div>

          {mutation.isPending && (
            <div className="mt-4 flex items-center gap-2 text-sm text-primary bg-primary/5 rounded-lg px-3 py-2">
              <Loader2 size={14} className="animate-spin" />
              تم رفع الملف — جارٍ التفريغ والتحليل...
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle size={14} />
              {error}
            </div>
          )}

          {retryError && (
            <div className="mt-4 flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle size={14} />
              {retryError}
            </div>
          )}

          {uploadedPendingId && !mutation.isPending && (() => {
            const uploaded = analyses.find((a) => a.id === uploadedPendingId);
            if (uploaded?.status === "done") return (
              <div className="mt-4 flex items-center gap-2 text-sm text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/20 rounded-lg px-3 py-2">
                <CheckCircle size={14} />
                اكتمل التحليل بنجاح
              </div>
            );
            return null;
          })()}
        </div>

        <div className="bg-card border border-border rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <HardDrive size={15} className="text-muted-foreground" />
            <h3 className="text-sm font-semibold text-foreground">التخزين الصوتي</h3>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <div className="flex items-center gap-2 text-muted-foreground">
              <HardDrive size={13} />
              <span>
                الحجم الإجمالي:{" "}
                <span className="text-foreground font-medium">
                  {cleanupStatus
                    ? cleanupStatus.storageTotalBytes >= 1024 * 1024
                      ? `${(cleanupStatus.storageTotalBytes / (1024 * 1024)).toFixed(1)} MB`
                      : cleanupStatus.storageTotalBytes >= 1024
                        ? `${(cleanupStatus.storageTotalBytes / 1024).toFixed(1)} KB`
                        : `${cleanupStatus.storageTotalBytes} B`
                    : "—"}
                </span>
              </span>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <FileAudio size={13} />
              <span>
                الملفات المخزنة:{" "}
                <span className="text-foreground font-medium">
                  {cleanupStatus ? cleanupStatus.storageFileCount : "—"}
                </span>
              </span>
            </div>
          </div>

          <div className="border-t border-border pt-3">
            <div className="flex items-center gap-2 mb-2">
              <Trash2 size={13} className="text-muted-foreground" />
              <span className="text-xs font-semibold text-muted-foreground">التنظيف التلقائي</span>
            </div>
            {cleanupStatus?.lastRunAt ? (
              <div className="flex flex-wrap gap-4 text-sm">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Clock size={13} />
                  <span>
                    آخر تشغيل:{" "}
                    <span className="text-foreground font-medium">
                      {formatDistanceToNow(new Date(cleanupStatus.lastRunAt), { addSuffix: true, locale: ar })}
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Trash2 size={13} />
                  <span>
                    ملفات محذوفة:{" "}
                    <span className="text-foreground font-medium">{cleanupStatus.lastDeletedCount ?? 0}</span>
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                لم تُشغَّل عملية التنظيف بعد منذ بدء الخادم — تعمل تلقائياً كل 24 ساعة.
              </p>
            )}
          </div>

          {orphanedFiles.length > 0 && (
            <div className="border-t border-border pt-3 space-y-2">
              <div className="flex items-center gap-2">
                <FileAudio size={13} className="text-amber-500" />
                <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 flex-1">
                  تسجيلات بدون تحليل ({orphanedFiles.length})
                </span>
                {orphanedFiles.length > 1 && (
                  <button
                    onClick={() => deleteAllOrphansMutation.mutate()}
                    disabled={deleteAllOrphansMutation.isPending || deleteOrphanMutation.isPending || analyzeOrphanMutation.isPending}
                    className={cn(
                      "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors flex-shrink-0",
                      deleteAllOrphansMutation.isPending || deleteOrphanMutation.isPending || analyzeOrphanMutation.isPending
                        ? "bg-muted text-muted-foreground cursor-not-allowed"
                        : "bg-destructive text-white hover:bg-destructive/90"
                    )}
                  >
                    {deleteAllOrphansMutation.isPending ? (
                      <><Loader2 size={11} className="animate-spin" />جارٍ الحذف</>
                    ) : (
                      <><Trash2 size={11} />حذف الكل</>
                    )}
                  </button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                هذه الملفات موجودة في التخزين لكن لا يوجد لها سجل تحليل — اضغط "تحليل" لتفريغها وتحليلها.
              </p>
              <div className="space-y-2">
                {orphanedFiles.map((f) => {
                  const name = f.objectPath.split("/").pop() ?? f.objectPath;
                  const audioUrl = `/api/analysis/audio/object?path=${encodeURIComponent(f.objectPath)}`;
                  const isAnalyzing = analyzeOrphanMutation.isPending && analyzeOrphanMutation.variables === f.objectPath;
                  const isDeleting = deleteOrphanMutation.isPending && deleteOrphanMutation.variables === f.objectPath;
                  const isBusy = isAnalyzing || isDeleting;
                  return (
                    <div key={f.objectPath} className="bg-muted/40 rounded-lg p-3 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <p className="text-xs text-muted-foreground font-mono truncate flex-1">{name}</p>
                        <button
                          onClick={() => analyzeOrphanMutation.mutate(f.objectPath)}
                          disabled={isBusy}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors flex-shrink-0",
                            isBusy
                              ? "bg-muted text-muted-foreground cursor-not-allowed"
                              : "bg-primary text-white hover:bg-primary/90"
                          )}
                        >
                          {isAnalyzing ? (<><Loader2 size={11} className="animate-spin" />جارٍ التحليل</>) : (<><Sparkles size={11} />تحليل</>)}
                        </button>
                        <button
                          onClick={() => deleteOrphanMutation.mutate(f.objectPath)}
                          disabled={isBusy}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors flex-shrink-0",
                            isBusy
                              ? "bg-muted text-muted-foreground cursor-not-allowed"
                              : "bg-destructive text-white hover:bg-destructive/90"
                          )}
                        >
                          {isDeleting ? (<><Loader2 size={11} className="animate-spin" />جارٍ الحذف</>) : (<><Trash2 size={11} />حذف</>)}
                        </button>
                      </div>
                      <audio controls className="w-full h-8" src={audioUrl} preload="none" />
                    </div>
                  );
                })}
              </div>
              {analyzeOrphanMutation.error && (
                <p className="text-xs text-destructive flex items-center gap-1">
                  <AlertCircle size={11} />
                  {(analyzeOrphanMutation.error as Error).message}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
