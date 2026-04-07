import { Layout } from "@/components/Layout";
import {
  useGetHourlyAnalytics,
  useGetDailyAnalytics,
  useGetDashboard,
  useGetDevices,
} from "@workspace/api-client-react";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

const PIE_COLORS = [
  "hsl(183,98%,22%)",
  "hsl(217,91%,60%)",
  "hsl(142,76%,36%)",
  "hsl(0,84%,60%)",
];

const tooltipStyle = {
  contentStyle: {
    background: "hsl(var(--card))",
    border: "1px solid hsl(var(--border))",
    borderRadius: 8,
    fontSize: 12,
  },
};

export default function AnalyticsPage() {
  const { data: hourly, isLoading: hourlyLoading } = useGetHourlyAnalytics();
  const { data: daily, isLoading: dailyLoading } = useGetDailyAnalytics();
  const { data: dashboard } = useGetDashboard();
  const { data: devices } = useGetDevices();

  const hourlyData =
    hourly?.map((h) => ({ hour: `${h.hour}:00`, مكالمات: h.count })) ?? [];

  const dailyData =
    daily?.slice(-30).map((d) => ({
      date: d.date.slice(5),
      واردة: d.incoming,
      فائتة: d.missed,
      صادرة: d.outgoing,
    })) ?? [];

  const callersTrendData =
    daily?.slice(-30).map((d) => ({
      date: d.date.slice(5),
      جديد: d.newCallers,
      عائد: d.returningCallers,
    })) ?? [];

  const pieData = dashboard
    ? [
        { name: "واردة", value: dashboard.callTypeDistribution.incoming },
        { name: "صادرة", value: dashboard.callTypeDistribution.outgoing },
        { name: "فائتة", value: dashboard.callTypeDistribution.missed },
        { name: "مرفوضة", value: dashboard.callTypeDistribution.rejected },
      ]
    : [];

  const devicesData =
    devices?.map((d) => ({
      name: d.device_name ?? d.device_id.slice(0, 8),
      مكالمات: d.call_count,
    })) ?? [];

  return (
    <Layout title="التحليلات">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Daily trend chart */}
        <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm lg:col-span-2" data-testid="daily-trend-chart">
          <h3 className="font-semibold text-sm mb-4">الاتجاه اليومي (30 يوم)</h3>
          {dailyLoading ? (
            <div className="h-52 bg-muted rounded-lg animate-pulse" />
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={dailyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" interval={4} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip {...tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="واردة" stroke="hsl(183,98%,22%)" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="فائتة" stroke="hsl(0,84%,60%)" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="صادرة" stroke="hsl(217,91%,60%)" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* New vs returning callers chart */}
        <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm lg:col-span-2" data-testid="new-vs-returning-chart">
          <h3 className="font-semibold text-sm mb-1">المتصلون الجدد مقابل العائدون (30 يوم)</h3>
          <p className="text-xs text-muted-foreground mb-4">مقارنة المتصلين الذين اتصلوا لأول مرة مع المتصلين المعتادين</p>
          {dailyLoading ? (
            <div className="h-48 bg-muted rounded-lg animate-pulse" />
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={callersTrendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" interval={4} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip {...tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="جديد"
                  stackId="1"
                  stroke="hsl(142,76%,36%)"
                  fill="hsl(142,76%,36%,0.3)"
                  fillOpacity={0.3}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="عائد"
                  stackId="1"
                  stroke="hsl(183,98%,22%)"
                  fill="hsl(183,98%,22%)"
                  fillOpacity={0.2}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Hourly distribution */}
        <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm" data-testid="hourly-chart">
          <h3 className="font-semibold text-sm mb-4">التوزيع بالساعة</h3>
          {hourlyLoading ? (
            <div className="h-48 bg-muted rounded-lg animate-pulse" />
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={hourlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="hour" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" interval={2} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="مكالمات" fill="hsl(183,98%,22%)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Type distribution pie */}
        <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm" data-testid="type-distribution-chart">
          <h3 className="font-semibold text-sm mb-4">توزيع أنواع المكالمات</h3>
          <ResponsiveContainer width="100%" height={200}>
            <PieChart>
              <Pie
                data={pieData}
                cx="50%"
                cy="50%"
                outerRadius={80}
                innerRadius={50}
                paddingAngle={3}
                dataKey="value"
              >
                {pieData.map((_, i) => (
                  <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* Devices chart */}
        {devicesData.length > 0 && (
          <div className="bg-card border border-card-border rounded-xl p-5 shadow-sm lg:col-span-2" data-testid="devices-chart">
            <h3 className="font-semibold text-sm mb-4">توزيع المكالمات بالجهاز</h3>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={devicesData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" width={80} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="مكالمات" fill="hsl(217,91%,60%)" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </Layout>
  );
}
