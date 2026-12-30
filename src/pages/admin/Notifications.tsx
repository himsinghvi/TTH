import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, MessageCircle, Sparkles } from "lucide-react";
import { api, qs } from "../../lib/api";
import { relative } from "../../lib/format";
import { errorText, toast } from "../../lib/toast";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, PageLoader, Tabs, cn } from "../../components/ui";

interface Note {
  id: string; audience: string; channel: string; event_type: string; title: string; message: string; link: string | null;
  status: string; customer_id: string | null; customer_name: string | null; customer_phone: string | null;
  created_at: string; sent_at: string | null; read_at: string | null;
}

const ALERT_ICON: Record<string, string> = {
  REWARD: "🎁", BIRTHDAY: "🎂", REFERRAL: "🤝", SALE_CANCELLED: "🧾", NEW_CUSTOMER: "🌱", DELETE_REQUEST: "⚠️", FEEDBACK: "💬", MILESTONE: "🎟️",
};

export default function Notifications() {
  const qc = useQueryClient();
  const [tab, setTab] = useState("queue");
  const [preparing, setPreparing] = useState(false);
  const alerts = useQuery({ queryKey: ["notifications"], queryFn: () => api.get<{ items: Note[]; unread: number; whatsapp_queued: number }>("/notifications?limit=100") });
  const queue = useQuery({
    queryKey: ["wa-logs", tab],
    queryFn: () => api.get<{ items: Note[]; counts: Record<string, number> }>(`/notifications/logs${qs({ status: tab === "queue" ? "QUEUED" : "ALL", limit: 200 })}`),
    enabled: tab !== "alerts",
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["wa-logs"] });
    qc.invalidateQueries({ queryKey: ["notifications"] });
    qc.invalidateQueries({ queryKey: ["notifications-badge"] });
  };

  const send = async (n: Note) => {
    if (n.link) window.open(n.link, "_blank", "noopener");
    try {
      await api.post(`/notifications/${n.id}/sent`);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const skip = async (n: Note) => {
    try {
      await api.post(`/notifications/${n.id}/skip`);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <div>
      <PageHeader
        title="Messages"
        subtitle="Alerts for you, and WhatsApp messages ready to send to customers"
        actions={
          <Button variant="outline" loading={preparing} onClick={async () => {
            setPreparing(true);
            try {
              const r = await api.post<{ birthdays: number; win_back: number; expiring: number }>("/notifications/prepare-daily");
              const total = r.birthdays + r.win_back + r.expiring;
              toast.success(total ? `Prepared: ${r.birthdays} birthday, ${r.win_back} we-miss-you, ${r.expiring} expiring-reward messages` : "Nothing new to prepare today");
              setTab("queue");
              refresh();
            } catch (e) {
              toast.error(errorText(e));
            } finally {
              setPreparing(false);
            }
          }}>
            <Sparkles className="h-4 w-4" /> Prepare today's messages
          </Button>
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: "queue", label: "WhatsApp to send", count: alerts.data?.whatsapp_queued },
          { value: "alerts", label: "Alerts", count: alerts.data?.unread },
          { value: "log", label: "Message log" },
        ]}
      />

      {tab === "alerts" && (
        alerts.isLoading ? <PageLoader /> : alerts.error ? <ErrorState error={alerts.error} /> : (
          <Card>
            {(alerts.data?.unread ?? 0) > 0 && (
              <div className="flex justify-end border-b border-stone-100 px-4 py-2">
                <Button size="sm" variant="ghost" onClick={async () => { await api.post("/notifications/read-all"); refresh(); }}><CheckCheck className="h-4 w-4" /> Mark all read</Button>
              </div>
            )}
            {!alerts.data?.items.length ? (
              <EmptyState icon="🔔" title="No alerts yet" text="You'll see rewards unlocked, birthdays, referrals and cancelled bills here." />
            ) : (
              <div className="divide-y divide-stone-100">
                {alerts.data.items.map((n) => {
                  const body = (
                    <div className={cn("flex items-start gap-3 px-4 py-3", !n.read_at && "bg-gold-50/60")}>
                      <span className="text-2xl">{ALERT_ICON[n.event_type] ?? "🔔"}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 font-medium">{n.title}{!n.read_at && <span className="h-2 w-2 rounded-full bg-gold-500" />}</div>
                        <div className="text-sm text-stone-600">{n.message}</div>
                        <div className="mt-0.5 text-xs text-stone-400">{relative(n.created_at)}</div>
                      </div>
                    </div>
                  );
                  const markRead = () => !n.read_at && api.patch(`/notifications/${n.id}/read`).then(refresh).catch(() => {});
                  return n.link ? (
                    <Link key={n.id} to={n.link} onClick={markRead} className="block hover:bg-cream/60">{body}</Link>
                  ) : (
                    <button key={n.id} onClick={markRead} className="block w-full text-left hover:bg-cream/60">{body}</button>
                  );
                })}
              </div>
            )}
          </Card>
        )
      )}

      {tab !== "alerts" && (
        queue.isLoading ? <PageLoader /> : queue.error ? <ErrorState error={queue.error} /> : (
          <>
            {tab === "queue" && (
              <p className="mb-3 rounded-xl bg-cream px-4 py-3 text-sm text-stone-600">
                Tap <b>Send</b> to open WhatsApp with the message already written, then press send in WhatsApp. Messages only go to customers who agreed to receive them.
              </p>
            )}
            <Card>
              {!queue.data?.items.length ? (
                <EmptyState icon="✅" title={tab === "queue" ? "All caught up" : "No messages yet"} text={tab === "queue" ? "Tap “Prepare today's messages” to queue birthday wishes and reminders." : undefined} />
              ) : (
                <div className="divide-y divide-stone-100">
                  {queue.data.items.map((n) => (
                    <div key={n.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#25D366]/15 text-[#128C7E]"><MessageCircle className="h-5 w-5" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {n.customer_id ? <Link to={`/admin/customers/${n.customer_id}`} className="font-medium">{n.customer_name}</Link> : <span className="font-medium">{n.customer_name}</span>}
                          <span className="text-xs text-stone-400">{n.customer_phone}</span>
                          <Badge>{n.title}</Badge>
                          {tab === "log" && <Badge status={n.status} />}
                        </div>
                        <p className="mt-1 text-sm text-stone-600">{n.message}</p>
                        <div className="mt-0.5 text-xs text-stone-400">{n.status === "SENT" ? `sent ${relative(n.sent_at)}` : relative(n.created_at)}</div>
                      </div>
                      {n.status === "QUEUED" && (
                        <div className="flex gap-2">
                          <Button size="sm" variant="ghost" onClick={() => skip(n)}>Skip</Button>
                          <Button size="sm" variant="success" onClick={() => send(n)}><MessageCircle className="h-4 w-4" /> Send</Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </>
        )
      )}
    </div>
  );
}
