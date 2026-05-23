import { Layout } from "@/components/Layout";
import {
  useGetContacts,
  useGetContactHistory,
  useUpsertContact,
  getGetContactsQueryKey,
  getGetContactHistoryQueryKey,
  useGetSheetsStatus,
} from "@workspace/api-client-react";
import { useState, useEffect } from "react";
import { Link, useSearch } from "wouter";
import { Search, X, Phone, Edit2, Save, Sheet, ExternalLink, BarChart2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ar } from "date-fns/locale";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

const CALL_TYPES: Record<string, { label: string; color: string }> = {
  INCOMING: { label: "واردة", color: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" },
  OUTGOING: { label: "صادرة", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  MISSED: { label: "فائتة", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  REJECTED: { label: "مرفوضة", color: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400" },
};

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}ث`;
  const m = Math.floor(seconds / 60);
  return `${m}د`;
}

function ContactHistoryPanel({
  phone,
  onClose,
}: {
  phone: string;
  onClose: () => void;
}) {
  const { data, isLoading } = useGetContactHistory(encodeURIComponent(phone), {
    query: { queryKey: getGetContactHistoryQueryKey(phone) },
  });
  const upsert = useUpsertContact();
  const qc = useQueryClient();
  const { toast } = useToast();

  const contact = data?.contact;
  const [editName, setEditName] = useState<string | null>(null);
  const [editNotes, setEditNotes] = useState<string | null>(null);

  const handleSave = () => {
    upsert.mutate(
      {
        data: {
          phone,
          name: editName ?? contact?.name ?? undefined,
          notes: editNotes ?? contact?.notes ?? undefined,
        },
      },
      {
        onSuccess: () => {
          toast({ title: "تم الحفظ", description: "تم تحديث معلومات جهة الاتصال" });
          qc.invalidateQueries({ queryKey: getGetContactsQueryKey() });
          qc.invalidateQueries({ queryKey: getGetContactHistoryQueryKey(phone) });
          setEditName(null);
          setEditNotes(null);
        },
        onError: () => {
          toast({ title: "خطأ", description: "فشل تحديث جهة الاتصال", variant: "destructive" });
        },
      }
    );
  };

  return (
    <div
      data-testid="contact-panel"
      className="fixed top-0 left-0 h-full w-80 bg-card border-r border-card-border shadow-xl z-50 flex flex-col"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-border">
        <h3 className="font-semibold text-sm">تفاصيل جهة الاتصال</h3>
        <button
          data-testid="close-contact-panel"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          <X size={18} />
        </button>
      </div>

      <div className="p-5 border-b border-border space-y-3">
        <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
          <Phone size={20} className="text-primary" />
        </div>

        <div>
          <div className="flex items-center gap-2">
            {editName !== null ? (
              <input
                data-testid="edit-contact-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="text-base font-bold bg-background border border-input rounded px-2 py-1 w-full focus:outline-none focus:ring-1 focus:ring-ring"
              />
            ) : (
              <p className="font-bold text-base">{contact?.name ?? "غير معروف"}</p>
            )}
            <button
              data-testid="edit-name-btn"
              onClick={() => setEditName(contact?.name ?? "")}
              className="text-muted-foreground hover:text-foreground"
            >
              <Edit2 size={13} />
            </button>
          </div>
          <p className="text-sm text-muted-foreground font-mono">{phone}</p>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="bg-muted/50 rounded-lg p-2">
            <p className="text-muted-foreground">إجمالي المكالمات</p>
            <p className="font-bold text-base mt-0.5">{contact?.call_count ?? 0}</p>
          </div>
          <div className="bg-muted/50 rounded-lg p-2">
            <p className="text-muted-foreground">أول اتصال</p>
            <p className="font-bold text-sm mt-0.5">
              {contact?.first_seen
                ? formatDistanceToNow(new Date(contact.first_seen), { locale: ar, addSuffix: true })
                : "—"}
            </p>
          </div>
        </div>

        <div>
          <label className="text-xs text-muted-foreground block mb-1">ملاحظات</label>
          <textarea
            data-testid="edit-contact-notes"
            value={editNotes !== null ? editNotes : (contact?.notes ?? "")}
            onChange={(e) => setEditNotes(e.target.value)}
            rows={2}
            className="w-full bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring resize-none"
            placeholder="أضف ملاحظة..."
          />
        </div>

        {(editName !== null || editNotes !== null) && (
          <button
            data-testid="save-contact-btn"
            onClick={handleSave}
            disabled={upsert.isPending}
            className="w-full flex items-center justify-center gap-2 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            <Save size={14} />
            {upsert.isPending ? "جارٍ الحفظ..." : "حفظ التغييرات"}
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        <h4 className="text-xs font-semibold text-muted-foreground uppercase mb-3">سجل المكالمات</h4>
        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 bg-muted rounded-lg animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {data?.calls?.map((call) => {
              const typeInfo = CALL_TYPES[call.type] ?? CALL_TYPES.INCOMING;
              return (
                <div
                  key={call.id}
                  data-testid={`history-call-${call.id}`}
                  className="flex items-center justify-between py-2 border-b border-border/50 last:border-0"
                >
                  <div>
                    <span className={`text-xs font-medium px-1.5 py-0.5 rounded-full ${typeInfo.color}`}>
                      {typeInfo.label}
                    </span>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {formatDistanceToNow(new Date(call.timestamp), { addSuffix: true, locale: ar })}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground">{formatDuration(call.duration)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ContactsPage() {
  const search_ = useSearch();
  const [search, setSearch] = useState("");
  const [selectedPhone, setSelectedPhone] = useState<string | null>(() => {
    const params = new URLSearchParams(search_);
    return params.get("phone") ?? null;
  });

  useEffect(() => {
    const params = new URLSearchParams(search_);
    const phone = params.get("phone");
    if (phone) setSelectedPhone(phone);
  }, [search_]);

  const params = { search: search || undefined };
  const { data: contacts, isLoading } = useGetContacts(params, {
    query: { queryKey: getGetContactsQueryKey(params) },
  });
  const { data: sheetsStatus } = useGetSheetsStatus();

  return (
    <Layout title="جهات الاتصال">
      {selectedPhone && (
        <>
          <div
            className="fixed inset-0 bg-black/30 z-40"
            onClick={() => setSelectedPhone(null)}
          />
          <ContactHistoryPanel phone={selectedPhone} onClose={() => setSelectedPhone(null)} />
        </>
      )}

      <div className="space-y-4">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative max-w-sm flex-1">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              data-testid="search-contacts"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الرقم..."
              className="w-full bg-card border border-input rounded-lg pr-9 pl-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring shadow-sm"
            />
          </div>

          {sheetsStatus?.connected && sheetsStatus.spreadsheetUrl && (
            <a
              href={sheetsStatus.spreadsheetUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="open-sheet-link"
              className="flex items-center gap-1.5 text-xs px-3 py-2 bg-emerald-600 text-white rounded-lg hover:opacity-90 transition-opacity"
            >
              <Sheet size={13} />
              فتح Google Sheet ↗
            </a>
          )}
        </div>

        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-border">
            <span className="text-sm text-muted-foreground">
              {isLoading ? "..." : `${contacts?.length ?? 0} جهة اتصال`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="contacts-table">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الاسم</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">رقم الهاتف</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">إجمالي المكالمات</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">أول اتصال</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">آخر اتصال</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">الوسوم</th>
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i} className="border-b border-border/60">
                        {Array.from({ length: 6 }).map((__, j) => (
                          <td key={j} className="px-4 py-3">
                            <div className="h-4 bg-muted rounded animate-pulse w-24" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : contacts?.map((contact) => (
                      <tr
                        key={contact.id}
                        data-testid={`contact-row-${contact.id}`}
                        onClick={() => setSelectedPhone(contact.phone)}
                        className="border-b border-border/60 hover:bg-muted/20 cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3 font-medium">{contact.name ?? "غير معروف"}</td>
                        <td className="px-4 py-3 text-muted-foreground font-mono text-xs">
                          <div className="flex items-center gap-1.5">
                            {contact.phone}
                            <Link
                              href={`/customer/${encodeURIComponent(contact.phone)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-muted-foreground/50 hover:text-primary transition-colors"
                              title="عرض تحليلات العميل"
                            >
                              <BarChart2 size={13} />
                            </Link>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-primary">{contact.call_count}</span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          {contact.first_seen
                            ? formatDistanceToNow(new Date(contact.first_seen), {
                                addSuffix: true,
                                locale: ar,
                              })
                            : "—"}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          {contact.last_seen
                            ? formatDistanceToNow(new Date(contact.last_seen), {
                                addSuffix: true,
                                locale: ar,
                              })
                            : "—"}
                        </td>
                        <td className="px-4 py-3">
                          {contact.tags ? (
                            <span className="text-xs bg-accent text-accent-foreground px-2 py-0.5 rounded-full">
                              {contact.tags}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Layout>
  );
}
