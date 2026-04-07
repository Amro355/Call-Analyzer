import { Layout } from "@/components/Layout";
import { useGetDashboard, useExportToSheets } from "@workspace/api-client-react";
import {
  PhoneIncoming,
  PhoneMissed,
  UserPlus,
  Clock,
  TrendingUp,
  TrendingDown,
  ExternalLink,
  Sheet,
} from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
} from "recharts";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";

const CALL_TYPES: Record<string, { label: string; color: string }> = {
  INCOMING: { label: "واردة", color: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" },
  OUTGOING: { label: "صادرة", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  MISSED: { label: "فائتة", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  REJECTED: { label: "مرفوضة", color: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400" },
};

const PIE_COLORS = ["hsl(183,98%,22%)", "hsl(217,91%,60%)", "hsl(142,76%,36%)", "hsl(0,84%,60%)"];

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
  const { toast } = useToast();

  const handleExportSheets = () => {
    exportToSheets.mutate(undefined as never, {
      onSuccess: (res) => {
        if (res.spreadsheetUrl) {
          toast({
            title: "تم التصدير",
            description: (
              <a href={res.spreadsheetUrl} target="_blank" rel="noreferrer" className="underline flex items-center gap-1">
                فتح الجدول <ExternalLink size={12} />
              </a>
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

  const pieData = stats
    ? [
        { name: "واردة", value: stats.callTypeDistribution.incoming },
        { name: "صادرة", value: stats.callTypeDistribution.outgoing },
        { name: "فائتة", value: stats.callTypeDistribution.missed },
        { name: "مرفوضة", value: stats.callTypeDistribution.rejected },
      ]
    : [];

  const trendData =
    stats?.dailyTrend?.map((d) => ({
      date: d.date.slice(5),
      واردة: d.incoming,
      فائتة: d.missed,
    })) ?? [];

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
              <button
                data-testid="export-sheets-btn"
                onClick={handleExportSheets}
                disabled={exportToSheets.isPending}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-primary text-primary-foreground rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                <Sheet size={13} />
                {exportToSheets.isPending ? "جارٍ التصدير..." : "تصدير Sheets"}
              </button>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip
                  contentStyle={{
                    background: "hsl(var(--card))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="واردة" stroke="hsl(183,98%,22%)" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="فائتة" stroke="hsl(0,84%,60%)" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm">
            <h3 className="font-semibold text-sm mb-4">توزيع أنواع المكالمات</h3>
            <ResponsiveContainer width="100%" height={160}>
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={45}
                  outerRadius={70}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {pieData.map((_, i) => (
                    <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "hsl(var(--card))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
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
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
  trend?: number;
  trendLabel?: string;
  color: string;
  testId: string;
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
    </div>
  );
}
