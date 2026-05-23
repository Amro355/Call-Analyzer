import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Layout } from "@/components/Layout";
import { useParams, useLocation } from "wouter";
import {
  Phone,
  FileAudio,
  Clock,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Minus,
  ChevronDown,
  ChevronUp,
  CheckCircle,
  Loader2,
  XCircle,
  AlertCircle,
  ArrowRight,
  Hash,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";

interface AnalysisResult {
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
  status: "pending" | "done" | "failed";
  error_message: string | null;
  audio_object_path: string | null;
  has_stored_audio?: boolean;
  created_at: string;
}

interface CustomerPageData {
  contact: {
    phone: string;
    name: string | null;
    call_count: number;
    first_seen: string | null;
    last_seen: string | null;
    notes: string | null;
    tags: string | null;
  };
  analyses: AnalysisResult[];
  stats: {
    total_analyses: number;
    last_analysis: string | null;
    evaluation_counts: Record<string, number>;
  };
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

function AnalysisCard({ item, onDelete }: { item: AnalysisResult; onDelete: (id: number) => void }) {
  const [showTranscript, setShowTranscript] = React.useState(false);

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
          <SentimentBadge sentiment={item.sentiment} />
          <EvaluationBadge evaluation={item.customer_evaluation} />
          {item.status === "pending" && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
              <Loader2 size={10} className="animate-spin" />
              جارٍ
            </span>
          )}
          {item.status === "failed" && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300">
              <XCircle size={10} />
              فشل
            </span>
          )}
          <button
            onClick={() => onDelete(item.id)}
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

import React from "react";

export default function CustomerPage() {
  const params = useParams<{ phone: string }>();
  const [, navigate] = useLocation();
  const qc = useQueryClient();

  const phone = decodeURIComponent(params.phone ?? "");

  const { data, isLoading, isError } = useQuery<CustomerPageData>({
    queryKey: ["customer", phone],
    queryFn: async () => {
      const res = await fetch(`/api/analysis/by-phone/${encodeURIComponent(phone)}`);
      if (!res.ok) throw new Error("فشل تحميل بيانات العميل");
      return res.json();
    },
    enabled: !!phone,
    refetchInterval: (query) => {
      const d = query.state.data as CustomerPageData | undefined;
      return d?.analyses.some((a) => a.status === "pending") ? 5000 : false;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      fetch(`/api/analysis/${id}`, { method: "DELETE" }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "فشل الحذف");
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customer", phone] });
      qc.invalidateQueries({ queryKey: ["analyses"] });
    },
  });

  const contact = data?.contact;
  const stats = data?.stats;
  const analyses = data?.analyses ?? [];

  const dominantEval = stats?.evaluation_counts
    ? Object.entries(stats.evaluation_counts).sort((a, b) => b[1] - a[1])[0]
    : null;

  return (
    <Layout title={contact?.name ?? phone}>
      <div className="max-w-4xl mx-auto space-y-6">
        <button
          onClick={() => navigate("/recording-analysis")}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowRight size={14} />
          العودة إلى التحليلات
        </button>

        {isLoading && (
          <div className="flex items-center justify-center py-20 text-muted-foreground gap-2">
            <Loader2 size={20} className="animate-spin" />
            جارٍ التحميل...
          </div>
        )}

        {isError && (
          <div className="bg-destructive/10 border border-destructive/20 rounded-xl p-6 flex items-center gap-3 text-destructive">
            <AlertCircle size={18} />
            تعذّر تحميل بيانات العميل
          </div>
        )}

        {!isLoading && !isError && contact && (
          <>
            <div className="bg-card border border-border rounded-xl p-6">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <Phone size={24} className="text-primary" />
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-xl font-bold text-foreground">{contact.name ?? "عميل غير معروف"}</h1>
                  <p className="text-sm text-muted-foreground font-mono mt-0.5 flex items-center gap-1">
                    <Hash size={12} />
                    {contact.phone}
                  </p>
                </div>
                {dominantEval && (
                  <EvaluationBadge evaluation={dominantEval[0]} />
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
                <div className="bg-muted/50 rounded-lg p-3 text-center">
                  <p className="text-xs text-muted-foreground mb-1">إجمالي التحليلات</p>
                  <p className="text-2xl font-bold text-primary">{stats?.total_analyses ?? 0}</p>
                </div>
                <div className="bg-muted/50 rounded-lg p-3 text-center">
                  <p className="text-xs text-muted-foreground mb-1">المكالمات المسجّلة</p>
                  <p className="text-2xl font-bold text-foreground">{contact.call_count}</p>
                </div>
                <div className="bg-muted/50 rounded-lg p-3 text-center">
                  <p className="text-xs text-muted-foreground mb-1">آخر تحليل</p>
                  <p className="text-sm font-semibold text-foreground mt-1">
                    {stats?.last_analysis
                      ? formatDistanceToNow(new Date(stats.last_analysis), { locale: ar, addSuffix: true })
                      : "—"}
                  </p>
                </div>
                <div className="bg-muted/50 rounded-lg p-3 text-center">
                  <p className="text-xs text-muted-foreground mb-1">أول اتصال</p>
                  <p className="text-sm font-semibold text-foreground mt-1">
                    {contact.first_seen
                      ? formatDistanceToNow(new Date(contact.first_seen), { locale: ar, addSuffix: true })
                      : "—"}
                  </p>
                </div>
              </div>

              {stats && Object.keys(stats.evaluation_counts).length > 0 && (
                <div className="mt-4 pt-4 border-t border-border">
                  <p className="text-xs font-semibold text-muted-foreground mb-2">توزيع التقييمات</p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(stats.evaluation_counts).map(([key, count]) => {
                      const info = EVAL_CONFIG[key];
                      if (!info) return null;
                      return (
                        <span key={key} className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold", info.color)}>
                          {info.label}
                          <span className="opacity-70">({count})</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {contact.notes && (
                <div className="mt-4 pt-4 border-t border-border">
                  <p className="text-xs font-semibold text-muted-foreground mb-1">ملاحظات</p>
                  <p className="text-sm text-foreground">{contact.notes}</p>
                </div>
              )}
            </div>

            <div>
              <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                <Sparkles size={14} className="text-primary" />
                التحليلات
                {analyses.length > 0 && (
                  <span className="bg-primary/10 text-primary text-xs px-2 py-0.5 rounded-full">{analyses.length}</span>
                )}
              </h2>

              {analyses.length === 0 ? (
                <div className="bg-card border border-border rounded-xl p-10 text-center">
                  <FileAudio size={36} className="text-muted-foreground/30 mx-auto mb-3" />
                  <p className="text-muted-foreground text-sm">لا توجد تحليلات لهذا العميل</p>
                  <p className="text-muted-foreground/60 text-xs mt-1">ارفع تسجيلاً مرتبطاً بهذا الرقم للبدء</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {analyses.map((item) => (
                    <AnalysisCard key={item.id} item={item} onDelete={(id) => deleteMutation.mutate(id)} />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
