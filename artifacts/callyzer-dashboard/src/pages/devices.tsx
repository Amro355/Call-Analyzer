import { Layout } from "@/components/Layout";
import { useGetDevices } from "@workspace/api-client-react";
import { Smartphone, Wifi, WifiOff } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";

export default function DevicesPage() {
  const { data: devices, isLoading } = useGetDevices();

  const now = Date.now();

  function isRecent(lastSync: string | null | undefined): boolean {
    if (!lastSync) return false;
    return now - new Date(lastSync).getTime() < 24 * 60 * 60 * 1000;
  }

  return (
    <Layout title="الأجهزة">
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Smartphone size={16} />
          <span>{isLoading ? "..." : `${devices?.length ?? 0} جهاز مسجل`}</span>
        </div>

        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="devices-table">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الجهاز</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">المالك</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">رقم الهاتف</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">آخر مزامنة</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">عدد المكالمات</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i} className="border-b border-border/60">
                        {Array.from({ length: 6 }).map((__, j) => (
                          <td key={j} className="px-4 py-3">
                            <div className="h-4 bg-muted rounded animate-pulse w-24" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : devices?.map((device) => {
                      const online = isRecent(device.last_sync);
                      return (
                        <tr
                          key={device.id}
                          data-testid={`device-row-${device.id}`}
                          className="border-b border-border/60 hover:bg-muted/20 transition-colors"
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                                <Smartphone size={15} className="text-primary" />
                              </div>
                              <div>
                                <p className="font-medium">{device.device_name ?? "جهاز غير معروف"}</p>
                                <p className="text-xs text-muted-foreground font-mono">{device.device_id.slice(0, 12)}…</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {device.owner_name ?? "—"}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground font-mono text-xs">
                            {device.phone_number ?? "—"}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground text-xs">
                            {device.last_sync
                              ? formatDistanceToNow(new Date(device.last_sync), {
                                  addSuffix: true,
                                  locale: ar,
                                })
                              : "لم تتم المزامنة"}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-primary">{device.call_count}</span>
                          </td>
                          <td className="px-4 py-3">
                            {online ? (
                              <span className="flex items-center gap-1.5 text-xs font-medium text-green-600 dark:text-green-400">
                                <Wifi size={13} />
                                نشط
                              </span>
                            ) : (
                              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                <WifiOff size={13} />
                                غير نشط
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Layout>
  );
}
