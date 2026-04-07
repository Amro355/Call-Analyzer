import { Layout } from "@/components/Layout";
import {
  useGetMissedCalls,
  useUpdateCallbackStatus,
  getGetMissedCallsQueryKey,
} from "@workspace/api-client-react";
import {
  PhoneMissed,
  Clock,
  Percent,
  TrendingDown,
  CheckCircle2,
  Phone,
} from "lucide-react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import { useQueryClient } from "@tanstack/react-query";

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

export default function MissedPage() {
  const { data, isLoading } = useGetMissedCalls();
  const updateCallback = useUpdateCallbackStatus();
  const queryClient = useQueryClient();

  const hourlyData = Array.from({ length: 24 }, (_, h) => {
    const found = data?.hourlyMissed?.find((x) => x.hour === h);
    return { hour: `${h}:00`, count: found?.count ?? 0 };
  });

  const hourlyBarData = {
    labels: hourlyData.map((d) => d.hour),
    datasets: [
      {
        label: "مكالمات فائتة",
        data: hourlyData.map((d) => d.count),
        backgroundColor: "hsla(0,84%,60%,0.8)",
        borderRadius: 4,
        borderSkipped: false,
      },
    ],
  };

  function toggleCallback(phone: string, currentDone: number) {
    updateCallback.mutate(
      { phone, data: { callback_done: currentDone === 0 } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetMissedCallsQueryKey() });
        },
      },
    );
  }

  return (
    <Layout title="المكالمات الفائتة">
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            testId="missed-today"
            title="فائتة اليوم"
            value={isLoading ? "…" : String(data?.stats?.today ?? 0)}
            icon={<PhoneMissed size={18} />}
            color="text-red-500"
          />
          <StatCard
            testId="missed-week"
            title="فائتة هذا الأسبوع"
            value={isLoading ? "…" : String(data?.stats?.week ?? 0)}
            icon={<TrendingDown size={18} />}
            color="text-orange-500"
          />
          <StatCard
            testId="missed-rate"
            title="معدل الفوات"
            value={isLoading ? "…" : `${data?.stats?.missRate ?? 0}%`}
            icon={<Percent size={18} />}
            color="text-purple-500"
          />
          <StatCard
            testId="missed-peak"
            title="ساعة الذروة"
            value={isLoading ? "…" : `${data?.stats?.peakHour ?? 0}:00`}
            icon={<Clock size={18} />}
            color="text-blue-500"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-card border border-card-border rounded-xl p-5 shadow-sm">
            <h3 className="font-semibold text-sm mb-4">توزيع المكالمات الفائتة بالساعة</h3>
            <div style={{ height: 220 }}>
              <Bar
                data={hourlyBarData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    legend: { display: false },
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
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-sm">أكثر المتصلين الفائتين</h3>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 size={12} className="text-green-500" />
                <span>تم الرد</span>
              </div>
            </div>
            <div className="space-y-3 overflow-y-auto max-h-72">
              {isLoading
                ? Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="flex items-center justify-between">
                      <div className="h-4 bg-muted rounded animate-pulse w-32" />
                      <div className="h-4 bg-muted rounded animate-pulse w-8" />
                    </div>
                  ))
                : data?.frequentMissed?.slice(0, 10).map((caller, idx) => {
                    const isDone = caller.callbackDone === 1;
                    return (
                      <div
                        key={caller.phone}
                        data-testid={`missed-caller-${idx}`}
                        className={`flex items-center justify-between py-1.5 border-b border-border/60 last:border-0 ${isDone ? "opacity-60" : ""}`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className={`text-sm font-medium truncate ${isDone ? "line-through text-muted-foreground" : ""}`}>
                            {caller.name ?? "غير معروف"}
                          </p>
                          <p className="text-xs text-muted-foreground font-mono">{caller.phone}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDistanceToNow(new Date(caller.lastAttempt), {
                              addSuffix: true,
                              locale: ar,
                            })}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 ms-2 shrink-0">
                          <span className="text-sm font-bold text-red-500 bg-red-50 dark:bg-red-900/30 px-2 py-1 rounded-lg">
                            {caller.count}
                          </span>
                          <button
                            data-testid={`callback-btn-${idx}`}
                            onClick={() => toggleCallback(caller.phone, caller.callbackDone)}
                            disabled={updateCallback.isPending}
                            title={isDone ? "إلغاء الرد" : "تم الرد"}
                            className={`p-1.5 rounded-lg transition-colors ${
                              isDone
                                ? "bg-green-100 text-green-600 dark:bg-green-900/40 hover:bg-green-200"
                                : "bg-muted text-muted-foreground hover:bg-green-100 hover:text-green-600"
                            }`}
                          >
                            {isDone ? (
                              <CheckCircle2 size={16} />
                            ) : (
                              <Phone size={16} />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}

function StatCard({
  title,
  value,
  icon,
  color,
  testId,
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
  color: string;
  testId: string;
}) {
  return (
    <div data-testid={testId} className="bg-card border border-card-border rounded-xl p-5 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <span className={color}>{icon}</span>
      </div>
      <div className="text-2xl font-bold text-foreground">{value}</div>
    </div>
  );
}
