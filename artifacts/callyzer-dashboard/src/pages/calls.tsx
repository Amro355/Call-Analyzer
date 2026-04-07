import { Layout } from "@/components/Layout";
import { useGetCalls, useGetDevices, getGetCallsQueryKey } from "@workspace/api-client-react";
import { useState } from "react";
import { Search, Download, ChevronRight, ChevronLeft, UserPlus, PhoneIncoming } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";

const CALL_TYPES: Record<string, { label: string; color: string }> = {
  INCOMING: { label: "واردة", color: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" },
  OUTGOING: { label: "صادرة", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  MISSED: { label: "فائتة", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  REJECTED: { label: "مرفوضة", color: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400" },
};

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}ث`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}د ${s}ث`;
}

export default function CallsPage() {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("");
  const [firstOnly, setFirstOnly] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const params = {
    search: search || undefined,
    type: (typeFilter || undefined) as "INCOMING" | "OUTGOING" | "MISSED" | "REJECTED" | undefined,
    device_id: deviceFilter || undefined,
    first_only: firstOnly || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    page,
    limit: 25,
  };

  const { data, isLoading } = useGetCalls(params, {
    query: { queryKey: getGetCallsQueryKey(params) },
  });

  const { data: devices } = useGetDevices();

  const totalPages = data ? Math.ceil(data.total / 25) : 1;

  const handleExportCsv = () => {
    const q = new URLSearchParams();
    if (search) q.set("search", search);
    if (typeFilter) q.set("type", typeFilter);
    if (deviceFilter) q.set("device_id", deviceFilter);
    if (firstOnly) q.set("first_only", "true");
    if (dateFrom) q.set("date_from", dateFrom);
    if (dateTo) q.set("date_to", dateTo);
    window.open(`/api/export/csv?${q.toString()}`, "_blank");
  };

  const isNewIncomingActive = typeFilter === "INCOMING" && firstOnly;

  function activateNewIncoming() {
    if (isNewIncomingActive) {
      setTypeFilter("");
      setFirstOnly(false);
    } else {
      setTypeFilter("INCOMING");
      setFirstOnly(true);
    }
    setPage(1);
  }

  return (
    <Layout title="جميع المكالمات">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2 mb-1">
          <button
            data-testid="quick-filter-new-incoming"
            onClick={activateNewIncoming}
            className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold border transition-all ${
              isNewIncomingActive
                ? "bg-primary text-primary-foreground border-primary shadow-md"
                : "bg-card border-card-border text-foreground hover:border-primary/60 hover:bg-primary/5"
            }`}
          >
            <PhoneIncoming size={14} />
            واردة جديدة
            <UserPlus size={13} className="opacity-80" />
            {isNewIncomingActive && data && (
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
            data-testid="export-csv-btn"
            onClick={handleExportCsv}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm hover:opacity-90 transition-opacity"
          >
            <Download size={14} />
            تصدير CSV
          </button>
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
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">رقم الهاتف</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">النوع</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المدة</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">التاريخ</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الجهاز</th>
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i} className="border-b border-border/60">
                        {Array.from({ length: 6 }).map((__, j) => (
                          <td key={j} className="px-4 py-3">
                            <div className="h-4 bg-muted rounded animate-pulse w-20" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : data?.calls?.map((call) => {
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
                                <span className="text-[10px] bg-primary text-primary-foreground rounded-full px-1.5 py-0.5">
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
                          <td className="px-4 py-3 text-muted-foreground text-xs">{call.device_id ?? "—"}</td>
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
