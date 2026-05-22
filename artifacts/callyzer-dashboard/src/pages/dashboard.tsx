import { Layout } from "@/components/Layout";
import { useGetDashboard, useExportToSheets, useGetSheetsStatus, getGetSheetsStatusQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  PhoneIncoming,
  PhoneMissed,
  UserPlus,
  Clock,
  TrendingUp,
  TrendingDown,
  ExternalLink,
  Sheet,
  CheckCircle2,
} from "lucide-react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  ArcElement,
  Filler,
  Title,
  Tooltip,
  Legend,
} from "chart.js";
import { Line, Doughnut } from "react-chartjs-2";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";

ChartJS.register(
  CategoryScale, LinearScale, PointElement, LineElement,
  ArcElement, Filler, Title, Tooltip, Legend,
);

const CALL_TYPES: Record<string, { label: string; color: string }> = {
  INCOMING: { label: "واردة", color: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" },
  OUTGOING: { label: "صادرة", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  MISSED: { label: "فائتة", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  REJECTED: { label: "مرفوضة", color: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400" },
};

const PRIMARY = "hsl(183,98%,22%)";
const RED = "hsl(0,84%,60%)";
const PIE_COLORS = [PRIMARY, "hsl(217,91%,60%)", "hsl(142,76%,36%)", RED];

function formatDuration(seconds: number): string {
  const total = Math.floor(seconds);
  if (total < 60) return `${total}ث`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s > 0 ? `${m}د ${s}ث` : `${m}د`;
}

export default function DashboardPage() {
  const { data, isLoading } = useGetDashboard();
  const exportToSheets = useExportToSheets();
  const { data: sheetsStatus } = useGetSheetsStatus();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const handleExportSheets = () => {
    exportToSheets.mutate(undefined, {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getGetSheetsStatusQueryKey() });
        if (res.success) {
          toast({
            title: "تم التصدير بنجاح ✓",
            description: (
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">{res.message}</p>
                <div className="flex flex-col gap-1">
                  {res.contactsUrl && (
                    <a href={res.contactsUrl} target="_blank" rel="noreferrer" className="underline flex items-center gap-1 text-xs">
                      جهات الاتصال <ExternalLink size={10} />
                    </a>
                  )}
                  {res.callsUrl && (
                    <a href={res.callsUrl} target="_blank" rel="noreferrer" className="underline flex items-center gap-1 text-xs">
                      جميع المكالمات <ExternalLink size={10} />
                    </a>
                  )}
                  {res.newCustomersUrl && (
                    <a href={res.newCustomersUrl} target="_blank" rel="noreferrer" className="underline flex items-center gap-1 text-xs">
                      العملاء الجدد <ExternalLink size={10} />
                    </a>
                  )}
                </div>
              </div>
            ),
          });
        } else {
          toast({ title: "تنبيه", description: res.message ?? "تم التصدير" });
        }
      },
      onError: () => {
        toast({ title: "خطأ", description: "فشل التصدير إلى Google Sheets", variant: "destructive" });
      },
    });
  };

  const stats = data;

  const doughnutData = {
    labels: ["واردة", "صادرة", "فائتة", "مرفوضة"],
    datasets: [
      {
        data: [
          stats?.callTypeDistribution.incoming ?? 0,
          stats?.callTypeDistribution.outgoing ?? 0,
          stats?.callTypeDistribution.missed ?? 0,
          stats?.callTypeDistribution.rejected ?? 0,
        ],
        backgroundColor: PIE_COLORS,
        borderWidth: 0,
        hoverOffset: 6,
      },
    ],
  };

  const trendChartData = {
    labels: stats?.dailyTrend?.map((d) => d.date.slice(5)) ?? [],
    datasets: [
      {
        label: "واردة",
        data: stats?.dailyTrend?.map((d) => d.incoming) ?? [],
        borderColor: PRIMARY,
        backgroundColor: PRIMARY + "22",
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.3,
        fill: false,
      },
      {
        label: "فائتة",
        data: stats?.dailyTrend?.map((d) => d.missed) ?? [],
        borderColor: RED,
        backgroundColor: RED + "22",
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.3,
        fill: false,
      },
    ],
  };

  const pieData = doughnutData.labels.map((name, i) => ({
    name,
    value: doughnutData.datasets[0].data[i],
  }));

  const todayVsYesterday =
    stats
      ? stats.totalCallsToday - stats.totalCallsYesterday
      : 0;

  return (
    <Layout title="لوحة التحكم">
      <div className="space-y-6">
        {(stats?.newCallersList?.length ?? 0) > 0 && (
          <div
            data-testid="new-callers-banner"
            className="bg-accent text-accent-foreground rounded-xl px-5 py-3 flex items-center gap-3 border border-primary/20"
          >
            <UserPlus size={18} className="text-primary flex-shrink-0" />
            <span className="text-sm font-medium">
              {stats!.newCallersList.length} متصل جديد اليوم:{" "}
              {stats!.newCallersList.slice(0, 3).map((c) => c.name ?? c.phone).join("، ")}
              {stats!.newCallersList.length > 3 && ` وآخرون`}
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            testId="kpi-total-calls"
            title="المكالمات اليوم"
            value={isLoading ? "…" : String(stats?.totalCallsToday ?? 0)}
            icon={<PhoneIncoming size={18} />}
            trend={todayVsYesterday}
            trendLabel="مقارنة بالأمس"
            color="text-primary"
          />
          <KpiCard
            testId="kpi-missed-calls"
            title="الفائتة اليوم"
            value={isLoading ? "…" : String(stats?.missedCallsToday ?? 0)}
            icon={<PhoneMissed size={18} />}
            color="text-red-500"
          />
          <KpiCard
            testId="kpi-new-callers"
            title="متصلون جدد اليوم"
            value={isLoading ? "…" : String(stats?.newCallersToday ?? 0)}
            icon={<UserPlus size={18} />}
            color="text-blue-500"
            linkTo="/calls?first_only=true"
            linkLabel="عرض التفاصيل"
          />
          <KpiCard
            testId="kpi-avg-duration"
            title="متوسط مدة المكالمة"
            value={isLoading ? "…" : formatDuration(stats?.avgDuration ?? 0)}
            icon={<Clock size={18} />}
            color="text-amber-500"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-card border border-card-border rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-sm">اتجاه المكالمات (7 أيام)</h3>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                {sheetsStatus?.connected ? (
                  <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                    <CheckCircle2 size={12} />
                    تصدير تلقائي مفعّل
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    لم تُنشأ الملفات بعد — اضغط تصدير
                  </span>
                )}
                {sheetsStatus?.connected && (
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {sheetsStatus.contactsUrl && (
                      <a href={sheetsStatus.contactsUrl} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1 text-xs px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg hover:opacity-90 transition-opacity"
                        data-testid="open-sheet-link">
                        <Sheet size={12} /> جهات الاتصال <ExternalLink size={10} />
                      </a>
                    )}
                    {sheetsStatus.callsUrl && (
                      <a href={sheetsStatus.callsUrl} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1 text-xs px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg hover:opacity-90 transition-opacity">
                        <Sheet size={12} /> المكالمات <ExternalLink size={10} />
                      </a>
                    )}
                    {sheetsStatus.newCustomersUrl && (
                      <a href={sheetsStatus.newCustomersUrl} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1 text-xs px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg hover:opacity-90 transition-opacity">
                        <Sheet size={12} /> العملاء الجدد <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                )}
                <button
                  data-testid="export-sheets-btn"
                  onClick={handleExportSheets}
                  disabled={exportToSheets.isPending}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-primary text-primary-foreground rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  <Sheet size={13} />
                  {exportToSheets.isPending ? "جارٍ التصدير..." : "تصدير إلى Google Sheets"}
                </button>
              </div>
            </div>
            <div style={{ height: 200 }}>
              <Line
                data={trendChartData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    legend: { position: "bottom", labels: { font: { size: 11 }, boxWidth: 12 } },
                    tooltip: { mode: "index", intersect: false },
                  },
                  scales: {
                    x: { ticks: { font: { size: 10 } }, grid: { color: "hsl(var(--border))" } },
                    y: { ticks: { font: { size: 10 } }, grid: { color: "hsl(var(--border))" } },
                  },
                }}
              />
            </div>
          </div>

          <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm">
            <h3 className="font-semibold text-sm mb-4">توزيع أنواع المكالمات</h3>
            <div style={{ height: 160 }}>
              <Doughnut
                data={doughnutData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  cutout: "60%",
                  plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { label: (ctx) => ` ${ctx.label}: ${ctx.parsed}` } },
                  },
                }}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5 mt-2">
              {pieData.map((entry, i) => (
                <div key={entry.name} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: PIE_COLORS[i] }} />
                  {entry.name}: <span className="font-semibold text-foreground">{entry.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-border">
            <h3 className="font-semibold text-sm">آخر المكالمات</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="recent-calls-table">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المتصل</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">رقم الهاتف</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">النوع</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المدة</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الوقت</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i} className="border-b border-border/60">
                      {Array.from({ length: 5 }).map((__, j) => (
                        <td key={j} className="px-4 py-3">
                          <div className="h-4 bg-muted rounded animate-pulse w-24" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (
                  stats?.recentCalls?.slice(0, 10).map((call) => {
                    const typeInfo = CALL_TYPES[call.type] ?? CALL_TYPES.INCOMING;
                    return (
                      <tr
                        key={call.id}
                        data-testid={`call-row-${call.id}`}
                        className={`border-b border-border/60 hover:bg-muted/20 transition-colors ${call.is_first_call ? "bg-accent/20" : ""}`}
                      >
                        <td className="px-4 py-3 font-medium">
                          <span className="flex items-center gap-2">
                            {call.caller_name ?? "غير معروف"}
                            {call.is_first_call === 1 && (
                              <span className="text-[10px] bg-primary text-primary-foreground rounded-full px-2 py-0.5">
                                جديد
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground font-mono text-xs">{call.phone}</td>
                        <td className="px-4 py-3">
                          <span className={`text-xs font-medium px-2 py-1 rounded-full ${typeInfo.color}`}>
                            {typeInfo.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{formatDuration(call.duration)}</td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          {formatDistanceToNow(new Date(call.timestamp), { addSuffix: true, locale: ar })}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Layout>
  );
}

function KpiCard({
  title,
  value,
  icon,
  trend,
  trendLabel,
  color,
  testId,
  linkTo,
  linkLabel,
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
  trend?: number;
  trendLabel?: string;
  color: string;
  testId: string;
  linkTo?: string;
  linkLabel?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="bg-card border border-card-border rounded-xl p-5 shadow-sm"
    >
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <span className={color}>{icon}</span>
      </div>
      <div className="text-2xl font-bold text-foreground">{value}</div>
      {trend !== undefined && (
        <div className="flex items-center gap-1 mt-1 text-xs text-muted-foreground">
          {trend > 0 ? (
            <TrendingUp size={12} className="text-green-500" />
          ) : trend < 0 ? (
            <TrendingDown size={12} className="text-red-500" />
          ) : null}
          <span className={trend > 0 ? "text-green-600" : trend < 0 ? "text-red-500" : ""}>
            {trend > 0 ? `+${trend}` : trend}
          </span>
          {trendLabel && <span>{trendLabel}</span>}
        </div>
      )}
      {linkTo && linkLabel && (
        <Link
          href={linkTo}
          data-testid={`${testId}-link`}
          className="inline-flex items-center gap-1 mt-2 text-xs text-primary hover:underline font-medium"
        >
          {linkLabel}
          <ExternalLink size={10} />
        </Link>
      )}
    </div>
  );
}
