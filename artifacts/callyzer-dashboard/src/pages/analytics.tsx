import { Layout } from "@/components/Layout";
import {
  useGetHourlyAnalytics,
  useGetDailyAnalytics,
  useGetDashboard,
  useGetDevices,
} from "@workspace/api-client-react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Filler,
  Title,
  Tooltip,
  Legend,
  type ChartOptions,
} from "chart.js";
import { Line, Bar, Doughnut } from "react-chartjs-2";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Filler,
  Title,
  Tooltip,
  Legend,
);

const PRIMARY = "hsl(183,98%,22%)";
const BLUE = "hsl(217,91%,60%)";
const GREEN = "hsl(142,76%,36%)";
const RED = "hsl(0,84%,60%)";
const ORANGE = "hsl(38,92%,50%)";

const baseLineOptions: ChartOptions<"line"> = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: "index", intersect: false },
  plugins: {
    legend: {
      position: "bottom" as const,
      labels: { font: { size: 11 }, padding: 16, usePointStyle: true },
    },
    tooltip: {
      backgroundColor: "hsl(var(--card))",
      titleColor: "hsl(var(--foreground))",
      bodyColor: "hsl(var(--muted-foreground))",
      borderColor: "hsl(var(--border))",
      borderWidth: 1,
      padding: 10,
    },
  },
  scales: {
    x: {
      grid: { color: "hsl(var(--border))" },
      ticks: { font: { size: 10 }, maxTicksLimit: 10 },
    },
    y: {
      grid: { color: "hsl(var(--border))" },
      ticks: { font: { size: 11 } },
      beginAtZero: true,
    },
  },
};

const baseBarOptions: ChartOptions<"bar"> = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: "hsl(var(--card))",
      titleColor: "hsl(var(--foreground))",
      bodyColor: "hsl(var(--muted-foreground))",
      borderColor: "hsl(var(--border))",
      borderWidth: 1,
      padding: 10,
    },
  },
  scales: {
    x: {
      grid: { display: false },
      ticks: { font: { size: 10 }, maxTicksLimit: 12 },
    },
    y: {
      grid: { color: "hsl(var(--border))" },
      ticks: { font: { size: 11 } },
      beginAtZero: true,
    },
  },
};

function SkeletonChart({ height = 200 }: { height?: number }) {
  return <div className="bg-muted rounded-lg animate-pulse" style={{ height }} />;
}

export default function AnalyticsPage() {
  const { data: hourly, isLoading: hourlyLoading } = useGetHourlyAnalytics();
  const { data: daily, isLoading: dailyLoading } = useGetDailyAnalytics();
  const { data: dashboard } = useGetDashboard();
  const { data: devices } = useGetDevices();

  const last30Days = daily?.slice(-30) ?? [];
  const dailyLabels = last30Days.map((d) => d.date.slice(5));

  const dailyLineData = {
    labels: dailyLabels,
    datasets: [
      {
        label: "واردة",
        data: last30Days.map((d) => d.incoming),
        borderColor: PRIMARY,
        backgroundColor: PRIMARY + "18",
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.4,
      },
      {
        label: "فائتة",
        data: last30Days.map((d) => d.missed),
        borderColor: RED,
        backgroundColor: RED + "18",
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.4,
      },
      {
        label: "صادرة",
        data: last30Days.map((d) => d.outgoing),
        borderColor: BLUE,
        backgroundColor: BLUE + "18",
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.4,
      },
    ],
  };

  const callersAreaData = {
    labels: dailyLabels,
    datasets: [
      {
        label: "جديد",
        data: last30Days.map((d) => d.newCallers ?? 0),
        borderColor: GREEN,
        backgroundColor: GREEN + "30",
        borderWidth: 2,
        pointRadius: 0,
        fill: true,
        tension: 0.4,
      },
      {
        label: "عائد",
        data: last30Days.map((d) => d.returningCallers ?? 0),
        borderColor: PRIMARY,
        backgroundColor: PRIMARY + "22",
        borderWidth: 2,
        pointRadius: 0,
        fill: true,
        tension: 0.4,
      },
    ],
  };

  const hourlyLabels = hourly?.map((h) => `${h.hour}:00`) ?? [];
  const hourlyBarData = {
    labels: hourlyLabels,
    datasets: [
      {
        label: "عدد المكالمات",
        data: hourly?.map((h) => h.count) ?? [],
        backgroundColor: PRIMARY + "cc",
        borderRadius: 4,
        borderSkipped: false,
      },
    ],
  };

  const pieLabels = ["واردة", "صادرة", "فائتة", "مرفوضة"];
  const pieValues = dashboard
    ? [
        dashboard.callTypeDistribution.incoming,
        dashboard.callTypeDistribution.outgoing,
        dashboard.callTypeDistribution.missed,
        dashboard.callTypeDistribution.rejected,
      ]
    : [0, 0, 0, 0];

  const doughnutData = {
    labels: pieLabels,
    datasets: [
      {
        data: pieValues,
        backgroundColor: [PRIMARY, BLUE, RED, ORANGE],
        borderWidth: 0,
        hoverOffset: 6,
      },
    ],
  };

  const doughnutOptions: ChartOptions<"doughnut"> = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: "62%",
    plugins: {
      legend: {
        position: "bottom" as const,
        labels: { font: { size: 11 }, padding: 14, usePointStyle: true },
      },
      tooltip: {
        backgroundColor: "hsl(var(--card))",
        titleColor: "hsl(var(--foreground))",
        bodyColor: "hsl(var(--muted-foreground))",
        borderColor: "hsl(var(--border))",
        borderWidth: 1,
        padding: 10,
      },
    },
  };

  const devicesList = devices ?? [];
  const devicesBarData = {
    labels: devicesList.map((d) => d.device_name ?? d.device_id.slice(0, 10)),
    datasets: [
      {
        label: "عدد المكالمات",
        data: devicesList.map((d) => d.call_count),
        backgroundColor: BLUE + "cc",
        borderRadius: 4,
        borderSkipped: false,
      },
    ],
  };

  const devicesBarOptions: ChartOptions<"bar"> = {
    ...baseBarOptions,
    indexAxis: "y" as const,
    plugins: { ...baseBarOptions.plugins, legend: { display: false } },
    scales: {
      x: { grid: { color: "hsl(var(--border))" }, ticks: { font: { size: 11 } }, beginAtZero: true },
      y: { grid: { display: false }, ticks: { font: { size: 11 } } },
    },
  };

  return (
    <Layout title="التحليلات">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div
          className="bg-card border border-card-border rounded-xl p-5 shadow-sm lg:col-span-2"
          data-testid="daily-trend-chart"
        >
          <h3 className="font-semibold text-sm mb-4">الاتجاه اليومي (30 يوم)</h3>
          <div style={{ height: 220 }}>
            {dailyLoading ? (
              <SkeletonChart height={220} />
            ) : (
              <Line data={dailyLineData} options={baseLineOptions} />
            )}
          </div>
        </div>

        <div
          className="bg-card border border-card-border rounded-xl p-5 shadow-sm lg:col-span-2"
          data-testid="new-vs-returning-chart"
        >
          <h3 className="font-semibold text-sm mb-1">المتصلون الجدد مقابل العائدون (30 يوم)</h3>
          <p className="text-xs text-muted-foreground mb-4">
            مقارنة المتصلين الذين اتصلوا لأول مرة مع المتصلين المعتادين
          </p>
          <div style={{ height: 200 }}>
            {dailyLoading ? (
              <SkeletonChart height={200} />
            ) : (
              <Line data={callersAreaData} options={baseLineOptions} />
            )}
          </div>
        </div>

        <div
          className="bg-card border border-card-border rounded-xl p-5 shadow-sm"
          data-testid="hourly-chart"
        >
          <h3 className="font-semibold text-sm mb-4">التوزيع بالساعة</h3>
          <div style={{ height: 200 }}>
            {hourlyLoading ? (
              <SkeletonChart height={200} />
            ) : (
              <Bar data={hourlyBarData} options={baseBarOptions} />
            )}
          </div>
        </div>

        <div
          className="bg-card border border-card-border rounded-xl p-5 shadow-sm"
          data-testid="type-distribution-chart"
        >
          <h3 className="font-semibold text-sm mb-4">توزيع أنواع المكالمات</h3>
          <div style={{ height: 200 }}>
            <Doughnut data={doughnutData} options={doughnutOptions} />
          </div>
        </div>

        {devicesList.length > 0 && (
          <div
            className="bg-card border border-card-border rounded-xl p-5 shadow-sm lg:col-span-2"
            data-testid="devices-chart"
          >
            <h3 className="font-semibold text-sm mb-4">توزيع المكالمات بالجهاز</h3>
            <div style={{ height: Math.max(160, devicesList.length * 36) }}>
              <Bar data={devicesBarData} options={devicesBarOptions} />
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
