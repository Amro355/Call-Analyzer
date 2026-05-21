import { useState, useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Layout } from "@/components/Layout";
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
} from "lucide-react";
import { cn } from "@/lib/utils";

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
  created_at: string;
}

async function fetchAnalyses(): Promise<AnalysisResult[]> {
  const res = await fetch("/api/analysis");
  if (!res.ok) throw new Error("فشل تحميل التحليلات");
  return res.json();
}

async function uploadRecording(formData: FormData): Promise<AnalysisResult> {
  const res = await fetch("/api/analysis/upload", {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "فشل الرفع" }));
    throw new Error(err.error ?? "فشل الرفع");
  }

  const body = await res.json();

  // 202 = async processing — poll until the result appears
  if (res.status === 202) {
    const filename: string = body.filename;
    const call_id: string | null = body.call_id ?? null;
    const deadline = Date.now() + 120_000; // 2-minute timeout

    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 3000));
      const listRes = await fetch("/api/analysis");
      if (!listRes.ok) continue;
      const list: AnalysisResult[] = await listRes.json();
      const found = list.find(
        (r) =>
          (call_id && r.call_id === call_id) ||
          r.filename === filename,
      );
      if (found) return found;
    }
    throw new Error("انتهت مهلة التحليل — جرب مجدداً أو تحقق من سجل التحليلات");
  }

  return body as AnalysisResult;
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

function AnalysisCard({ item }: { item: AnalysisResult }) {
  const [showTranscript, setShowTranscript] = useState(false);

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
            <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full flex items-center gap-1">
              <Hash size={10} />
              {item.phone}
            </span>
          )}
          <SentimentBadge sentiment={item.sentiment} />
          <EvaluationBadge evaluation={item.customer_evaluation} />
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
    </div>
  );
}

export default function RecordingAnalysisPage() {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [phone, setPhone] = useState("");
  const [latestResult, setLatestResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: analyses = [], isLoading } = useQuery({
    queryKey: ["analyses"],
    queryFn: fetchAnalyses,
  });

  const mutation = useMutation({
    mutationFn: uploadRecording,
    onSuccess: (data) => {
      setLatestResult(data);
      setSelectedFile(null);
      setPhone("");
      setError(null);
      qc.invalidateQueries({ queryKey: ["analyses"] });
    },
    onError: (e: Error) => {
      setError(e.message);
    },
  });

  const handleFile = (file: File) => {
    setSelectedFile(file);
    setLatestResult(null);
    setError(null);
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, []);

  const handleAnalyze = () => {
    if (!selectedFile) return;
    const fd = new FormData();
    fd.append("audio", selectedFile);
    if (phone.trim()) fd.append("phone", phone.trim());
    mutation.mutate(fd);
  };

  return (
    <Layout title="تحليل التسجيلات">
      <div className="max-w-4xl mx-auto space-y-6">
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

          <div className="mt-4 flex gap-3">
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="رقم الهاتف (اختياري)"
              className="flex-1 bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              dir="ltr"
            />
            <button
              onClick={handleAnalyze}
              disabled={!selectedFile || mutation.isPending}
              className={cn(
                "flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-medium transition-colors",
                selectedFile && !mutation.isPending
                  ? "bg-primary text-white hover:bg-primary/90"
                  : "bg-muted text-muted-foreground cursor-not-allowed"
              )}
            >
              {mutation.isPending ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  جارٍ التحليل...
                </>
              ) : (
                <>
                  <Sparkles size={15} />
                  تحليل
                </>
              )}
            </button>
          </div>

          {mutation.isPending && (
            <div className="mt-4 flex items-center gap-2 text-sm text-primary bg-primary/5 rounded-lg px-3 py-2">
              <Loader2 size={14} className="animate-spin" />
              يتم تفريغ الصوت وتحليله... قد يستغرق بضع ثوانٍ
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle size={14} />
              {error}
            </div>
          )}

          {latestResult && (
            <div className="mt-4">
              <div className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/20 rounded-lg px-3 py-2 mb-3">
                <CheckCircle size={14} />
                تم التحليل بنجاح!
              </div>
              <AnalysisCard item={latestResult} />
            </div>
          )}
        </div>

        <div>
          <h3 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
            <Clock size={14} />
            سجل التحليلات
            {analyses.length > 0 && (
              <span className="bg-primary/10 text-primary text-xs px-2 py-0.5 rounded-full">{analyses.length}</span>
            )}
          </h3>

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
          ) : (
            <div className="space-y-3">
              {analyses.filter((a) => a.id !== latestResult?.id).map((item) => (
                <AnalysisCard key={item.id} item={item} />
              ))}
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
